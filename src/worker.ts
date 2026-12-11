import crypto from "node:crypto";
import http from "node:http";
import https from "node:https";
import { availableBackends, getBackend, type RenderPayload } from "./backends.ts";
import { encodeRgbPng } from "./jobs.ts";
import { makeProof, newId } from "./protocol.ts";
import {
  describeResources,
  detectPlatform,
  readTelemetry,
  type TelemetrySnapshot,
} from "./resources.ts";
import { verifyPinnedCertificate } from "./tls.ts";

export interface WorkerOptions {
  name: string;
  secret: string;
  controllerUrl: string;
  speedPenaltyMs?: number;
  pollWaitS?: number;
  heartbeatMs?: number;
  thermalLimitC?: number;
  telemetryFn?: () => TelemetrySnapshot;
  faultMode?: "drop_result" | "ignore_thermal" | "always_fail" | null;
  caCertPem?: string;
  pinnedCertSha256?: string;
}

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

export class Worker {
  readonly name: string;
  readonly secret: string;
  readonly url: string;
  readonly speedPenaltyMs: number;
  readonly pollWaitS: number;
  readonly heartbeatMs: number;
  readonly thermalLimitC: number;
  readonly telemetryFn: () => TelemetrySnapshot;
  faultMode: "drop_result" | "ignore_thermal" | "always_fail" | null;
  readonly caCertPem?: string;
  readonly pinnedCertSha256?: string;

  nodeId: string | null = null;
  token: string | null = null;
  currentTaskId: string | null = null;
  tasksDone = 0;
  lastError: string | null = null;

  private stopping = false;
  private hbTimer: NodeJS.Timeout | null = null;
  private currentAbort: AbortController | null = null;

  constructor(opts: WorkerOptions) {
    this.name = opts.name;
    this.secret = opts.secret;
    this.url = opts.controllerUrl.replace(/\/$/, "");
    this.speedPenaltyMs = opts.speedPenaltyMs ?? 0;
    this.pollWaitS = opts.pollWaitS ?? 1.0;
    this.heartbeatMs = opts.heartbeatMs ?? 500;
    this.thermalLimitC = opts.thermalLimitC ?? 75.0;
    this.telemetryFn = opts.telemetryFn ?? (() => readTelemetry());
    this.faultMode = opts.faultMode ?? null;
    this.caCertPem = opts.caCertPem;
    this.pinnedCertSha256 = opts.pinnedCertSha256;
  }

  private async post<T = Record<string, unknown>>(
    reqPath: string,
    body: Record<string, unknown>,
    auth = true
  ): Promise<T> {
    const target = new URL(`${this.url}${reqPath}`);
    const payload = JSON.stringify(body);
    const headers: Record<string, string | number> = {
      "Content-Type": "application/json",
      "Content-Length": Buffer.byteLength(payload),
    };
    if (auth && this.token) {
      headers.Authorization = `Bearer ${this.token}`;
    }

    const isHttps = target.protocol === "https:";
    return await new Promise<T>((resolve, reject) => {
      const reqOptions: https.RequestOptions = {
        hostname: target.hostname,
        port: target.port || (isHttps ? 443 : 80),
        path: `${target.pathname}${target.search}`,
        method: "POST",
        headers,
        timeout: (this.pollWaitS + 10) * 1000,
      };

      if (isHttps) {
        reqOptions.rejectUnauthorized = true;
        if (this.caCertPem) {
          reqOptions.ca = this.caCertPem;
        }
        if (this.pinnedCertSha256) {
          const expectedPin = this.pinnedCertSha256;
          reqOptions.checkServerIdentity = (_host, cert) => {
            if (!cert.raw || !verifyPinnedCertificate(cert.raw, expectedPin)) {
              return new Error("TLS certificate pin mismatch");
            }
            return undefined;
          };
        }
      }

      const client = isHttps ? https : http;
      const req = client.request(reqOptions, (res) => {
        const chunks: Buffer[] = [];
        res.on("data", (chunk: Buffer) => chunks.push(chunk));
        res.on("end", () => {
          const text = Buffer.concat(chunks).toString("utf8");
          if ((res.statusCode ?? 500) >= 400) {
            const err = new Error(`HTTP ${res.statusCode}: ${text}`) as Error & {
              status?: number;
            };
            err.status = res.statusCode;
            reject(err);
            return;
          }
          try {
            resolve(JSON.parse(text) as T);
          } catch (e) {
            reject(e);
          }
        });
      });
      req.on("timeout", () => {
        req.destroy(new Error("request timeout"));
      });
      req.on("error", reject);
      req.write(payload);
      req.end();
    });
  }

  async benchmark(): Promise<number> {
    const b = getBackend("procedural");
    const t0 = performance.now();
    await b.render({ width: 96, height: 54, seed: 0 });
    return Math.round((performance.now() - t0) * 100) / 100;
  }

  async connect(): Promise<void> {
    const { ts, nonce, proof } = makeProof(this.secret, this.name);
    const benchMs = await this.benchmark();
    const res = await this.post<{ node_id: string; token: string }>(
      "/api/register",
      {
        name: this.name,
        ts,
        nonce,
        proof,
        platform: detectPlatform(),
        resources: describeResources(),
        backends: availableBackends(),
        bench_ms: benchMs,
        telemetry: this.telemetryFn(),
      },
      false
    );
    this.nodeId = res.node_id;
    this.token = res.token;
  }

  start(): this {
    void this.run();
    return this;
  }

  stop(): void {
    this.stopping = true;
    this.currentAbort?.abort();
    if (this.hbTimer) {
      clearInterval(this.hbTimer);
      this.hbTimer = null;
    }
  }

  private async run(): Promise<void> {
    while (!this.stopping) {
      try {
        await this.connect();
        break;
      } catch (e) {
        this.lastError = e instanceof Error ? e.message : String(e);
        await sleep(250);
      }
    }
    if (this.stopping) return;

    this.hbTimer = setInterval(() => {
      if (this.stopping || !this.nodeId) return;
      void this.post<{ ok: boolean; cancelled?: boolean }>("/api/heartbeat", {
        node_id: this.nodeId,
        task_id: this.currentTaskId,
        telemetry: this.telemetryFn(),
      })
        .then((hb) => {
          if (hb.cancelled && this.currentAbort) {
            this.currentAbort.abort();
          }
        })
        .catch(() => {});
    }, this.heartbeatMs);
    this.hbTimer.unref();

    while (!this.stopping) {
      try {
        const tel = this.telemetryFn();
        if (
          this.faultMode !== "ignore_thermal" &&
          tel.temp_c !== null &&
          tel.temp_c !== undefined &&
          tel.temp_c >= this.thermalLimitC
        ) {
          await sleep(this.pollWaitS * 1000);
          continue;
        }
        const res = await this.post<{
          task: { id: string; payload: RenderPayload; lease_token?: string } | null;
          reason?: string;
        }>("/api/poll", {
          node_id: this.nodeId,
          telemetry: tel,
          wait: this.pollWaitS,
        });
        if (!res.task) {
          if (res.reason === "throttled") {
            await sleep(this.pollWaitS * 1000);
          }
          continue;
        }
        if (this.faultMode === "drop_result") {
          this.stop();
          return;
        }
        await this.execute(res.task);
      } catch (e) {
        const status = (e as { status?: number }).status;
        this.lastError = e instanceof Error ? e.message : String(e);
        if (status === 401) {
          try {
            await this.connect();
          } catch {
            await sleep(350);
          }
        } else {
          await sleep(350);
        }
      }
    }
  }

  private async execute(task: {
    id: string;
    payload: RenderPayload;
    lease_token?: string;
  }): Promise<void> {
    const t0 = performance.now();
    this.currentTaskId = task.id;
    const body: Record<string, unknown> = {
      node_id: this.nodeId,
      task_id: task.id,
      lease_token: task.lease_token,
      idempotency_key: newId("idem"),
    };

    this.currentAbort = new AbortController();
    try {
      if (this.faultMode === "always_fail") {
        throw new Error("injected worker fault");
      }
      const payload = task.payload;
      const backend = getBackend(payload.backend ?? "procedural");
      const rendered = await backend.render(payload, this.currentAbort.signal);
      if (this.currentAbort.signal.aborted) {
        return;
      }
      if (this.speedPenaltyMs > 0) {
        await sleep(this.speedPenaltyMs);
      }
      const w = Math.trunc(payload.width);
      const [y0, y1] = payload.region ?? [0, Math.trunc(payload.height)];
      const png = encodeRgbPng(rendered.rgb, w, y1 - y0);
      const sha256 = crypto.createHash("sha256").update(png).digest("hex");
      body.ok = true;
      body.png_b64 = png.toString("base64");
      body.sha256 = sha256;
      body.render_ms = Math.round((performance.now() - t0) * 100) / 100;
      body.execution_provider = rendered.executionProvider;
      body.reported_model_id = rendered.modelId;
    } catch (e) {
      if (this.currentAbort.signal.aborted) {
        return;
      }
      body.ok = false;
      body.error = e instanceof Error ? e.message : String(e);
      this.lastError = String(body.error);
    } finally {
      this.currentAbort = null;
    }

    try {
      // Safeguard 7: Increment tasksDone only after server explicitly accepts the result
      const ack = await this.post<{ accepted?: boolean }>("/api/result", body);
      if (ack.accepted) {
        this.tasksDone += 1;
      }
    } catch (e) {
      this.lastError = e instanceof Error ? e.message : String(e);
    } finally {
      this.currentTaskId = null;
    }
  }
}
