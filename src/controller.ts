import crypto from "node:crypto";
import express, { type Request, type Response, type Router } from "express";
import { allRegisteredBackends, type RenderPayload } from "./backends.ts";
import { CineClusterDB, type JobRow, type NodeRow, type TaskRow } from "./db.ts";
import { DASHBOARD_HTML } from "./dashboard.ts";
import {
  assembleGif,
  assembleMp4,
  decodePng,
  interpolateFrames,
  makeTasks,
  measureTemporalCoherence,
  stitch,
  validateJob,
  type PartitionMode,
  type SchedulerMode,
  type ValidatedParams,
} from "./jobs.ts";
import { defaultModelManager } from "./models.ts";
import { newId, newToken, sha256Hex, timingSafeEqualStr, VERSION, verifyProof } from "./protocol.ts";
import { pickTaskForNode, updateEwmaThroughput } from "./scheduler.ts";
import {
  AuthManager,
  ConcurrencyLimiter,
  getBearer,
  getClientIp,
  RateLimiter,
  securityHeadersMiddleware,
} from "./security.ts";

export interface Telemetry {
  temp_c?: number | null;
  battery_pct?: number | null;
  charging?: boolean | null;
  load?: number | null;
  ram_available_mb?: number | null;
}

class AuthError extends Error {}
class ForbiddenError extends Error {}
class BadRequestError extends Error {}
class ConflictError extends Error {}

export interface ControllerOptions {
  dbPath?: string;
  secret?: string;
  leaseS?: number;
  nodeTimeoutS?: number;
  nodeTokenTtlS?: number;
  maxAttempts?: number;
  thermalLimitC?: number;
  minBatteryPct?: number;
  name?: string;
  tlsEnabled?: boolean;
  tlsFingerprint?: string | null;
  rateLimitMax?: number;
  maxConcurrent?: number;
  requireNonce?: boolean;
}

export class Controller {
  readonly db: CineClusterDB;
  readonly auth: AuthManager;
  readonly rateLimiter: RateLimiter;
  readonly concurrencyLimiter: ConcurrencyLimiter;
  readonly leaseS: number;
  readonly nodeTimeoutS: number;
  readonly nodeTokenTtlS: number;
  readonly maxAttempts: number;
  readonly thermalLimitC: number;
  readonly minBatteryPct: number;
  readonly name: string;
  readonly started: number;
  readonly tlsEnabled: boolean;
  readonly tlsFingerprint: string | null;
  readonly requireNonce: boolean;

  private waiters = new Set<() => void>();
  private reaperTimer: NodeJS.Timeout | null = null;
  private stopping = false;
  private lastBenchmarkSummary: Record<string, unknown> | null = null;

  constructor(opts: ControllerOptions = {}) {
    this.db = new CineClusterDB(opts.dbPath ?? "data/cinecluster.db");
    this.auth = new AuthManager(this.db, opts.secret);
    this.rateLimiter = new RateLimiter(opts.rateLimitMax ?? 240, 60_000);
    this.concurrencyLimiter = new ConcurrencyLimiter(opts.maxConcurrent ?? 128);
    this.leaseS = opts.leaseS ?? 30.0;
    this.nodeTimeoutS = opts.nodeTimeoutS ?? 10.0;
    this.nodeTokenTtlS = opts.nodeTokenTtlS ?? 86400;
    this.maxAttempts = opts.maxAttempts ?? 3;
    this.thermalLimitC = opts.thermalLimitC ?? 75.0;
    this.minBatteryPct = opts.minBatteryPct ?? 15;
    this.name = opts.name ?? "cinecluster";
    this.started = Date.now() / 1000;
    this.tlsEnabled = Boolean(opts.tlsEnabled);
    this.tlsFingerprint = opts.tlsFingerprint ?? null;
    this.requireNonce = Boolean(opts.requireNonce);
  }

  start(): this {
    this.reap();
    if (!this.reaperTimer) {
      this.reaperTimer = setInterval(() => this.reap(), 150);
      this.reaperTimer.unref();
    }
    return this;
  }

  stop(): void {
    this.stopping = true;
    if (this.reaperTimer) {
      clearInterval(this.reaperTimer);
      this.reaperTimer = null;
    }
    this.rateLimiter.stop();
    this.notifyAll();
    this.db.close();
  }

  setBenchmarkSummary(summary: Record<string, unknown>): void {
    this.lastBenchmarkSummary = summary;
  }

  private notifyAll(): void {
    for (const wake of this.waiters) {
      wake();
    }
    this.waiters.clear();
  }

  private waitForChange(ms: number): Promise<void> {
    if (this.stopping || ms <= 0) return Promise.resolve();
    return new Promise((resolve) => {
      const timer = setTimeout(() => {
        this.waiters.delete(wake);
        resolve();
      }, ms);
      const wake = () => {
        clearTimeout(timer);
        this.waiters.delete(wake);
        resolve();
      };
      this.waiters.add(wake);
    });
  }

  private isThrottled(tel: Telemetry): boolean {
    const t = tel.temp_c;
    const b = tel.battery_pct;
    const chg = tel.charging;
    const hot = t !== null && t !== undefined && t >= this.thermalLimitC;
    const low = b !== null && b !== undefined && b < this.minBatteryPct && !chg;
    return Boolean(hot || low);
  }

  register(body: Record<string, unknown>, ip = "local") {
    const name = String(body.name ?? "").trim().slice(0, 64);
    const nonce = typeof body.nonce === "string" ? body.nonce : undefined;
    if (this.requireNonce && !nonce) {
      this.auth.rejectedAuthCount += 1;
      this.db.recordAudit(name || "unknown", ip, "node_register", "node", "denied", {
        reason: "missing nonce",
      });
      throw new AuthError("replay nonce required");
    }

    const secret = this.auth.getWorkerPairingSecret();
    if (!name || !verifyProof(secret, name, body.ts, body.proof, undefined, nonce)) {
      this.auth.rejectedAuthCount += 1;
      this.db.recordAudit(name || "unknown", ip, "node_register", "node", "denied", {
        reason: "bad pairing proof",
      });
      throw new AuthError("bad pairing proof");
    }

    if (nonce && !this.db.consumeNonce(nonce, 120)) {
      this.auth.rejectedAuthCount += 1;
      this.db.recordAudit(name, ip, "node_register", "node", "denied", {
        reason: "replayed nonce",
      });
      throw new AuthError("replayed pairing nonce");
    }

    const now = Date.now() / 1000;
    const token = newToken();
    const tokenHash = sha256Hex(token);
    const tokenExpiresAt = now + this.nodeTokenTtlS;
    const platform = String(body.platform ?? "unknown").slice(0, 48);
    const resourcesJson = JSON.stringify(body.resources ?? {});
    const backendsJson = JSON.stringify(
      Array.isArray(body.backends) ? body.backends.map(String) : []
    );
    const benchMs = typeof body.bench_ms === "number" ? body.bench_ms : null;
    const tel = (body.telemetry as Telemetry | undefined) ?? {};
    const throttled = this.isThrottled(tel) ? 1 : 0;

    const nid = this.db.runInTransaction(() => {
      const existing = this.db.db
        .prepare("SELECT * FROM nodes WHERE name = ?")
        .get(name) as NodeRow | undefined;

      const nodeId = existing?.id ?? newId("node");

      if (existing) {
        if (existing.current_task_id) {
          const abandoned = this.db.db
            .prepare("SELECT * FROM tasks WHERE id = ?")
            .get(existing.current_task_id) as TaskRow | undefined;
          if (abandoned && abandoned.status === "leased") {
            this.failOrRequeueLocked(abandoned, "node re-registered");
          }
        }
        this.db.db
          .prepare(
            `UPDATE nodes SET
              token_hash = ?, token_expires_at = ?, revoked = 0, platform = ?,
              resources_json = ?, backends_json = ?, bench_ms = ?, telemetry_json = ?,
              last_seen = ?, online = 1, current_task_id = NULL, throttled = ?
            WHERE id = ?`
          )
          .run(
            tokenHash,
            tokenExpiresAt,
            platform,
            resourcesJson,
            backendsJson,
            benchMs,
            JSON.stringify(tel),
            now,
            throttled,
            nodeId
          );
      } else {
        this.db.db
          .prepare(
            `INSERT INTO nodes (
              id, name, token_hash, token_expires_at, revoked, platform,
              resources_json, backends_json, bench_ms, ewma_ms_per_mpix,
              telemetry_json, last_seen, online, current_task_id, throttled,
              completed, failed, busy_ms, registered_at
            ) VALUES (?, ?, ?, ?, 0, ?, ?, ?, ?, NULL, ?, ?, 1, NULL, ?, 0, 0, 0, ?)`
          )
          .run(
            nodeId,
            name,
            tokenHash,
            tokenExpiresAt,
            platform,
            resourcesJson,
            backendsJson,
            benchMs,
            JSON.stringify(tel),
            now,
            throttled,
            now
          );
      }

      this.db.recordAudit(name, ip, "node_register", nodeId, "success", { platform });
      return nodeId;
    });

    this.notifyAll();
    return {
      node_id: nid,
      token,
      token_expires_at: tokenExpiresAt,
      lease_s: this.leaseS,
      controller: this.name,
    };
  }

  authNode(nodeId: unknown, token: string, ip = "local"): NodeRow {
    const id = String(nodeId ?? "");
    const row = this.db.db
      .prepare("SELECT * FROM nodes WHERE id = ?")
      .get(id) as NodeRow | undefined;
    const now = Date.now() / 1000;
    if (
      !row ||
      row.revoked === 1 ||
      row.token_expires_at <= now ||
      !token ||
      !timingSafeEqualStr(sha256Hex(token), row.token_hash)
    ) {
      this.auth.rejectedAuthCount += 1;
      this.db.recordAudit(id || "unknown", ip, "node_auth", id || "unknown", "denied");
      throw new AuthError("bad or expired node token");
    }
    return row;
  }

  revokeNode(nodeId: string, ip = "local"): boolean {
    const changed = this.db.runInTransaction(() => {
      const node = this.db.db
        .prepare("SELECT * FROM nodes WHERE id = ?")
        .get(nodeId) as NodeRow | undefined;
      if (!node) return false;
      if (node.current_task_id) {
        const task = this.db.db
          .prepare("SELECT * FROM tasks WHERE id = ?")
          .get(node.current_task_id) as TaskRow | undefined;
        if (task && task.status === "leased") {
          this.failOrRequeueLocked(task, "node token revoked");
        }
      }
      this.db.db
        .prepare("UPDATE nodes SET revoked = 1, online = 0, current_task_id = NULL WHERE id = ?")
        .run(nodeId);
      this.db.recordAudit("admin", ip, "revoke_node", nodeId, "success");
      return true;
    });
    if (changed) this.notifyAll();
    return changed;
  }

  heartbeat(node: NodeRow, body: Record<string, unknown>) {
    const now = Date.now() / 1000;
    const tel = (body.telemetry as Telemetry | undefined) ?? {};
    const throttled = this.isThrottled(tel) ? 1 : 0;
    const taskId = typeof body.task_id === "string" ? body.task_id : null;

    let activeTaskId: string | null = null;
    this.db.runInTransaction(() => {
      this.db.db
        .prepare("UPDATE nodes SET last_seen = ?, online = 1, telemetry_json = ?, throttled = ? WHERE id = ?")
        .run(now, JSON.stringify(tel), throttled, node.id);

      // Safeguard 1: Only extend the lease of the exact task currently leased to this exact node
      const freshNode = this.db.db
        .prepare("SELECT current_task_id FROM nodes WHERE id = ?")
        .get(node.id) as { current_task_id: string | null } | undefined;

      activeTaskId = freshNode?.current_task_id ?? null;
      if (taskId && activeTaskId === taskId) {
        this.db.db
          .prepare(
            "UPDATE tasks SET lease_expires = ? WHERE id = ? AND node_id = ? AND status = 'leased'"
          )
          .run(now + this.leaseS, taskId, node.id);
      }
    });
    return {
      ok: true,
      throttled: Boolean(throttled),
      active_task_id: activeTaskId,
      cancelled: Boolean(taskId && activeTaskId !== taskId),
    };
  }

  async poll(node: NodeRow, body: Record<string, unknown>) {
    const wait = Math.min(Math.max(Number(body.wait ?? 0) || 0, 0), 25.0);
    const deadline = Date.now() + wait * 1000;

    while (true) {
      const now = Date.now() / 1000;
      const tel = (body.telemetry as Telemetry | undefined) ?? {};
      const throttled = this.isThrottled(tel) ? 1 : 0;

      const outcome = this.db.runInTransaction(() => {
        const fresh = this.db.db
          .prepare("SELECT * FROM nodes WHERE id = ?")
          .get(node.id) as NodeRow | undefined;
        if (!fresh || fresh.revoked === 1 || fresh.token_expires_at <= now) {
          return { authFailed: true as const };
        }
        this.db.db
          .prepare(
            "UPDATE nodes SET last_seen = ?, online = 1, telemetry_json = ?, throttled = ? WHERE id = ?"
          )
          .run(now, JSON.stringify(tel), throttled, node.id);
        fresh.last_seen = now;
        fresh.online = 1;
        fresh.telemetry_json = JSON.stringify(tel);
        fresh.throttled = throttled;

        if (throttled) {
          return { throttled: true as const };
        }
        const task = this.pickLocked(fresh);
        return { task };
      });

      if ("authFailed" in outcome && outcome.authFailed) {
        throw new AuthError("node token invalidated");
      }
      if ("throttled" in outcome && outcome.throttled) {
        return { task: null, reason: "throttled" };
      }
      if (outcome.task) {
        return { task: outcome.task };
      }

      const remaining = deadline - Date.now();
      if (remaining <= 0 || this.stopping) {
        return { task: null, reason: "empty" };
      }
      await this.waitForChange(Math.min(remaining, 500));
    }
  }

  private pickLocked(node: NodeRow): {
    id: string;
    payload: RenderPayload;
    lease_s: number;
    lease_token: string;
  } | null {
    if (node.current_task_id) return null;

    const queuedTasks = this.db.db
      .prepare(
        `SELECT t.*, j.scheduler_mode
         FROM tasks t
         JOIN jobs j ON j.id = t.job_id
         WHERE t.status = 'queued' AND j.status = 'running'
         ORDER BY j.created_at ASC, t.idx ASC`
      )
      .all() as unknown as Array<TaskRow & { scheduler_mode: SchedulerMode }>;

    if (queuedTasks.length === 0) return null;

    const allOnlineNodes = this.db.db
      .prepare("SELECT * FROM nodes WHERE online = 1 AND revoked = 0")
      .all() as unknown as NodeRow[];

    const mode: SchedulerMode = queuedTasks[0]?.scheduler_mode === "lpt" ? "lpt" : "adaptive";
    const chosen = pickTaskForNode(node, queuedTasks, allOnlineNodes, mode);
    if (!chosen) return null;

    const now = Date.now() / 1000;
    const leaseToken = newId("lease");
    const updateInfo = this.db.db
      .prepare(
        `UPDATE tasks
         SET status = 'leased', node_id = ?, attempts = attempts + 1, lease_expires = ?, lease_token = ?
         WHERE id = ? AND status = 'queued'`
      )
      .run(node.id, now + this.leaseS, leaseToken, chosen.id);

    if (Number(updateInfo.changes) !== 1) {
      return null;
    }

    this.db.db
      .prepare("UPDATE nodes SET current_task_id = ? WHERE id = ?")
      .run(chosen.id, node.id);

    this.db.db
      .prepare(
        "INSERT INTO task_attempts (task_id, job_id, node_id, attempt, started_at, status) VALUES (?, ?, ?, ?, ?, 'leased')"
      )
      .run(chosen.id, chosen.job_id, node.id, chosen.attempts + 1, now);

    return {
      id: chosen.id,
      payload: JSON.parse(chosen.payload_json) as RenderPayload,
      lease_s: this.leaseS,
      lease_token: leaseToken,
    };
  }

  result(node: NodeRow, body: Record<string, unknown>, ip = "local") {
    const taskId = String(body.task_id ?? "");
    const leaseToken = typeof body.lease_token === "string" ? body.lease_token : null;
    const idempotencyKey =
      typeof body.idempotency_key === "string" ? body.idempotency_key : null;

    // Validate image bytes outside DB write lock if ok=true
    let ok = Boolean(body.ok);
    let err = body.error ? String(body.error) : null;
    let pngBuf: Buffer | null = null;
    let decodedSize: [number, number] | null = null;

    if (ok) {
      try {
        const b64 = String(body.png_b64 ?? "");
        pngBuf = Buffer.from(b64, "base64");
        const digest = crypto.createHash("sha256").update(pngBuf).digest("hex");
        if (digest !== body.sha256) {
          throw new Error("sha256 mismatch");
        }
        const img = decodePng(pngBuf);
        decodedSize = [img.width, img.height];
      } catch (e) {
        ok = false;
        err = `invalid result: ${e instanceof Error ? e.message : String(e)}`;
      }
    }

    let finishedJobId: string | null = null;
    const response = this.db.runInTransaction(() => {
      const task = this.db.db
        .prepare("SELECT * FROM tasks WHERE id = ?")
        .get(taskId) as TaskRow | undefined;

      if (!task) {
        throw new BadRequestError("unknown task");
      }
      if (task.status === "done" || task.status === "failed" || task.status === "cancelled") {
        this.db.recordAudit(node.name, ip, "task_result", task.id, "rejected", {
          reason: `already_${task.status}`,
        });
        return { accepted: false, reason: `task already ${task.status}` };
      }
      if (task.status !== "leased" || task.node_id !== node.id) {
        this.db.recordAudit(node.name, ip, "task_result", task.id, "rejected", {
          reason: "stale_lease_owner",
          expected_node: task.node_id,
        });
        return { accepted: false, reason: "stale result: worker does not hold active lease" };
      }
      if (task.lease_token && leaseToken !== task.lease_token) {
        this.db.recordAudit(node.name, ip, "task_result", task.id, "rejected", {
          reason: "stale_lease_token",
        });
        return { accepted: false, reason: "stale or missing lease token" };
      }
      if (idempotencyKey && task.idempotency_key === idempotencyKey) {
        return { accepted: false, reason: "duplicate idempotency key" };
      }

      const expectedShape = JSON.parse(task.shape_json) as [number, number];
      if (
        ok &&
        decodedSize &&
        (decodedSize[0] !== expectedShape[0] || decodedSize[1] !== expectedShape[1])
      ) {
        ok = false;
        err = `invalid result: size (${decodedSize[0]}, ${decodedSize[1]}) != expected (${expectedShape[0]}, ${expectedShape[1]})`;
      }

      const now = Date.now() / 1000;
      // Clear node's current task pointer
      this.db.db
        .prepare("UPDATE nodes SET current_task_id = NULL WHERE id = ? AND current_task_id = ?")
        .run(node.id, task.id);

      if (!ok || !pngBuf) {
        this.db.db
          .prepare("UPDATE nodes SET failed = failed + 1 WHERE id = ?")
          .run(node.id);
        this.db.db
          .prepare(
            "UPDATE task_attempts SET finished_at = ?, status = 'failed', error = ? WHERE task_id = ? AND node_id = ? AND attempt = ? AND finished_at IS NULL"
          )
          .run(now, err ?? "worker error", task.id, node.id, task.attempts);

        this.failOrRequeueLocked(task, err ?? "worker error");
        return { accepted: false, reason: "failure recorded" };
      }

      const renderMs = Math.max(0, Number(body.render_ms ?? 0) || 0);
      const payloadMeta = JSON.parse(task.payload_json) as RenderPayload;
      const rawProvider =
        typeof body.execution_provider === "string" && body.execution_provider.trim().length > 0
          ? body.execution_provider.trim().slice(0, 32)
          : payloadMeta.backend === "onnx"
            ? "cpu"
            : "cpu-js";
      const taskUpdate = this.db.db
        .prepare(
          `UPDATE tasks
           SET status = 'done', result_png = ?, render_ms = ?, idempotency_key = ?, execution_provider = ?, error = NULL
           WHERE id = ? AND status = 'leased' AND node_id = ?`
        )
        .run(pngBuf, renderMs, idempotencyKey, rawProvider, task.id, node.id);

      if (Number(taskUpdate.changes) !== 1) {
        return { accepted: false, reason: "concurrent lease state change" };
      }

      const freshNode = this.db.db
        .prepare("SELECT ewma_ms_per_mpix FROM nodes WHERE id = ?")
        .get(node.id) as { ewma_ms_per_mpix: number | null } | undefined;
      const newEwma = updateEwmaThroughput(
        freshNode?.ewma_ms_per_mpix ?? null,
        renderMs,
        task.cost
      );

      this.db.db
        .prepare(
          "UPDATE nodes SET completed = completed + 1, busy_ms = busy_ms + ?, ewma_ms_per_mpix = ? WHERE id = ?"
        )
        .run(renderMs, newEwma, node.id);

      this.db.db
        .prepare(
          "UPDATE task_attempts SET finished_at = ?, status = 'done', render_ms = ?, execution_provider = ? WHERE task_id = ? AND node_id = ? AND attempt = ? AND finished_at IS NULL"
        )
        .run(now, renderMs, rawProvider, task.id, node.id, task.attempts);

      finishedJobId = task.job_id;
      return { accepted: true, execution_provider: rawProvider };
    });

    if (finishedJobId) {
      this.maybeFinishJob(finishedJobId);
    }
    this.notifyAll();
    return response;
  }

  private failOrRequeueLocked(task: TaskRow, err: string): void {
    const now = Date.now() / 1000;
    if (task.node_id) {
      this.db.db
        .prepare("UPDATE nodes SET current_task_id = NULL WHERE id = ? AND current_task_id = ?")
        .run(task.node_id, task.id);
    }

    if (task.attempts >= this.maxAttempts) {
      this.db.db
        .prepare("UPDATE tasks SET status = 'failed', error = ? WHERE id = ? AND status != 'done'")
        .run(err, task.id);
      this.db.db
        .prepare(
          "UPDATE jobs SET status = 'failed', finished_at = ?, error = ? WHERE id = ? AND status = 'running'"
        )
        .run(now, err, task.job_id);
      this.db.recordAudit("controller", "internal", "job_failed", task.job_id, "failed", {
        task_id: task.id,
        error: err,
      });
    } else {
      this.db.db
        .prepare(
          `UPDATE tasks
           SET status = 'queued', node_id = NULL, lease_expires = 0, lease_token = NULL, error = ?
           WHERE id = ? AND status = 'leased'`
        )
        .run(err, task.id);
      this.db.db
        .prepare(
          "UPDATE task_attempts SET finished_at = COALESCE(finished_at, ?), status = 'requeued', error = ? WHERE task_id = ? AND attempt = ? AND finished_at IS NULL"
        )
        .run(now, err, task.id, task.attempts);
    }
  }

  submit(kind: string, params: Record<string, unknown>, actor = "admin", ip = "local"): string {
    const p: ValidatedParams = validateJob(kind, params);
    const specs = makeTasks(kind as "image" | "video", p);
    const jobId = newId("job");
    const now = Date.now() / 1000;

    this.db.runInTransaction(() => {
      this.db.db
        .prepare(
          `INSERT INTO jobs (
            id, kind, params_json, prompt, model_id, partition_mode, scheduler_mode,
            status, created_at, finished_at, outputs_json, error
          ) VALUES (?, ?, ?, ?, ?, ?, ?, 'running', ?, NULL, '[]', NULL)`
        )
        .run(
          jobId,
          kind,
          JSON.stringify(p),
          p.prompt,
          p.model_id,
          p.partition_mode,
          p.scheduler_mode,
          now
        );

      const ins = this.db.db.prepare(
        `INSERT INTO tasks (
          id, job_id, idx, payload_json, shape_json, cost, status,
          node_id, attempts, lease_expires, lease_token, idempotency_key,
          result_png, render_ms, error
        ) VALUES (?, ?, ?, ?, ?, ?, 'queued', NULL, 0, 0, NULL, NULL, NULL, 0, NULL)`
      );
      specs.forEach((spec, idx) => {
        ins.run(
          newId("t"),
          jobId,
          idx,
          JSON.stringify(spec.payload),
          JSON.stringify(spec.shape),
          spec.cost
        );
      });

      this.db.recordAudit(actor, ip, "submit_job", jobId, "success", {
        kind,
        model_id: p.model_id,
        partition_mode: p.partition_mode,
        scheduler_mode: p.scheduler_mode,
        tasks: specs.length,
      });
    });

    this.notifyAll();
    return jobId;
  }

  cancelJob(jobId: string, actor = "admin", ip = "local"): { found: boolean; cancelled: boolean } {
    const now = Date.now() / 1000;
    const outcome = this.db.runInTransaction(() => {
      const job = this.db.db
        .prepare("SELECT status FROM jobs WHERE id = ?")
        .get(jobId) as { status: string } | undefined;
      if (!job) return { found: false, cancelled: false };
      if (job.status !== "running") return { found: true, cancelled: false };

      this.db.db
        .prepare(
          "UPDATE nodes SET current_task_id = NULL WHERE current_task_id IN (SELECT id FROM tasks WHERE job_id = ? AND status = 'leased')"
        )
        .run(jobId);

      this.db.db
        .prepare(
          `UPDATE tasks
           SET status = 'cancelled', node_id = NULL, lease_expires = 0, lease_token = NULL, error = 'cancelled by operator'
           WHERE job_id = ? AND status IN ('queued', 'leased')`
        )
        .run(jobId);

      this.db.db
        .prepare(
          "UPDATE task_attempts SET finished_at = ?, status = 'cancelled', error = 'cancelled by operator' WHERE job_id = ? AND finished_at IS NULL"
        )
        .run(now, jobId);

      this.db.db
        .prepare(
          "UPDATE jobs SET status = 'cancelled', finished_at = ?, error = 'cancelled by operator' WHERE id = ? AND status = 'running'"
        )
        .run(now, jobId);

      this.db.recordAudit(actor, ip, "cancel_job", jobId, "success");
      return { found: true, cancelled: true };
    });
    if (outcome.cancelled) {
      this.notifyAll();
    }
    return outcome;
  }

  private maybeFinishJob(jobId: string): void {
    const job = this.db.db
      .prepare("SELECT * FROM jobs WHERE id = ?")
      .get(jobId) as JobRow | undefined;
    if (!job || job.status !== "running") return;

    const tasks = this.db.db
      .prepare("SELECT * FROM tasks WHERE job_id = ? ORDER BY idx ASC")
      .all(jobId) as unknown as TaskRow[];

    if (tasks.length === 0 || tasks.some((t) => t.status !== "done" || !t.result_png)) {
      return;
    }

    const p = JSON.parse(job.params_json) as ValidatedParams;
    if (job.kind === "image") {
      const bands = tasks.map((t) => {
        const payload = JSON.parse(t.payload_json) as RenderPayload;
        return {
          y0: payload.region?.[0] ?? 0,
          coreY0: payload.core_region?.[0],
          coreY1: payload.core_region?.[1],
          png: Buffer.from(t.result_png!),
        };
      });
      const png = stitch(bands, p.width, p.height, p.partition_mode as PartitionMode);
      this.db.runInTransaction(() => {
        const cur = this.db.db
          .prepare("SELECT status FROM jobs WHERE id = ?")
          .get(jobId) as { status: string } | undefined;
        if (!cur || cur.status !== "running") return;
        this.db.db
          .prepare(
            "INSERT OR REPLACE INTO job_outputs (job_id, name, mime, data) VALUES (?, 'image', 'image/png', ?)"
          )
          .run(jobId, png);
        this.db.db
          .prepare("UPDATE jobs SET status = 'done', finished_at = ?, outputs_json = ? WHERE id = ?")
          .run(Date.now() / 1000, JSON.stringify(["image"]), jobId);
      });
    } else {
      const rawFrames = tasks.map((t) => Buffer.from(t.result_png!));
      const frames = p.interpolate_x2 && rawFrames.length >= 2 ? interpolateFrames(rawFrames) : rawFrames;
      const fps = p.fps ?? 12;
      const gif = assembleGif(frames, fps);
      const coherence = measureTemporalCoherence(frames);
      this.db.runInTransaction(() => {
        const cur = this.db.db
          .prepare("SELECT status FROM jobs WHERE id = ?")
          .get(jobId) as { status: string } | undefined;
        if (!cur || cur.status !== "running") return;
        this.db.db
          .prepare(
            "INSERT OR REPLACE INTO job_outputs (job_id, name, mime, data) VALUES (?, 'gif', 'image/gif', ?)"
          )
          .run(jobId, gif);
        const updatedParams = {
          ...p,
          temporal_coherence: coherence,
          rendered_frames: rawFrames.length,
          output_frames: frames.length,
        };
        this.db.db
          .prepare(
            "UPDATE jobs SET status = 'done', finished_at = ?, outputs_json = ?, params_json = ? WHERE id = ?"
          )
          .run(Date.now() / 1000, JSON.stringify(["gif"]), JSON.stringify(updatedParams), jobId);
      });

      void assembleMp4(frames, fps).then((mp4) => {
        if (!mp4 || this.stopping) return;
        try {
          this.db.runInTransaction(() => {
            const cur = this.db.db
              .prepare("SELECT outputs_json FROM jobs WHERE id = ?")
              .get(jobId) as { outputs_json: string } | undefined;
            if (!cur) return;
            const outs = new Set<string>(JSON.parse(cur.outputs_json || "[]") as string[]);
            outs.add("mp4");
            this.db.db
              .prepare(
                "INSERT OR REPLACE INTO job_outputs (job_id, name, mime, data) VALUES (?, 'mp4', 'video/mp4', ?)"
              )
              .run(jobId, mp4);
            this.db.db
              .prepare("UPDATE jobs SET outputs_json = ? WHERE id = ?")
              .run(JSON.stringify(Array.from(outs).sort()), jobId);
          });
        } catch {
          // db may be closed during shutdown
        }
      });
    }
  }

  reap(): void {
    if (this.stopping) return;
    const now = Date.now() / 1000;
    const changed = this.db.runInTransaction(() => {
      let anyRequeued = false;
      const expiredTasks = this.db.db
        .prepare("SELECT * FROM tasks WHERE status = 'leased' AND lease_expires < ?")
        .all(now) as unknown as TaskRow[];
      for (const t of expiredTasks) {
        this.failOrRequeueLocked(t, "lease expired");
        anyRequeued = true;
      }
      this.db.db
        .prepare("UPDATE nodes SET online = 0 WHERE online = 1 AND ? - last_seen > ?")
        .run(now, this.nodeTimeoutS);
      return anyRequeued;
    });
    if (changed) {
      this.notifyAll();
    }
  }

  nodeView(n: NodeRow) {
    const now = Date.now() / 1000;
    const age = Math.max(0, now - n.last_seen);
    const state =
      n.revoked === 1
        ? "revoked"
        : n.online === 0
          ? "offline"
          : n.throttled === 1
            ? "throttled"
            : n.current_task_id
              ? "busy"
              : "idle";
    const r = JSON.parse(n.resources_json || "{}") as {
      cpu?: { cores?: number; model?: string | null };
      ram_mb?: { total?: number | null; available?: number | null };
      gpus?: string[];
      npu?: string;
    };
    const tel = JSON.parse(n.telemetry_json || "{}") as Telemetry;
    const backends = JSON.parse(n.backends_json || "[]") as string[];
    return {
      id: n.id,
      name: n.name,
      platform: n.platform,
      state,
      revoked: n.revoked === 1,
      cores: r.cpu?.cores ?? null,
      cpu_model: r.cpu?.model ?? null,
      ram_mb: r.ram_mb?.total ?? null,
      ram_available_mb: tel.ram_available_mb ?? r.ram_mb?.available ?? null,
      gpus: r.gpus ?? [],
      npu: r.npu ?? "unknown",
      backends,
      temp_c: tel.temp_c ?? null,
      battery_pct: tel.battery_pct ?? null,
      charging: tel.charging ?? null,
      load: tel.load ?? null,
      bench_ms: n.bench_ms,
      ewma_ms_per_mpix: n.ewma_ms_per_mpix,
      current_task: n.current_task_id,
      completed: n.completed,
      failed: n.failed,
      busy_s: Math.round((n.busy_ms / 1000) * 1000) / 1000,
      last_seen_s: Math.round(age * 10) / 10,
    };
  }

  jobView(j: JobRow) {
    const tasks = this.db.db
      .prepare("SELECT status, node_id, attempts, render_ms, execution_provider FROM tasks WHERE job_id = ?")
      .all(j.id) as unknown as Array<{
      status: string;
      node_id: string | null;
      attempts: number;
      render_ms: number;
      execution_provider: string | null;
    }>;
    const done = tasks.filter((t) => t.status === "done").length;
    const end = j.finished_at ?? Date.now() / 1000;
    const perNode: Record<string, number> = {};
    const providers = new Set<string>();
    const nodeNames = new Map<string, string>();
    const allNodes = this.db.db
      .prepare("SELECT id, name FROM nodes")
      .all() as Array<{ id: string; name: string }>;
    for (const row of allNodes) {
      nodeNames.set(row.id, row.name);
    }
    let avgTaskMs = 0;
    for (const t of tasks) {
      if (t.status === "done" && t.node_id) {
        const name = nodeNames.get(t.node_id) ?? t.node_id;
        perNode[name] = (perNode[name] ?? 0) + 1;
        avgTaskMs += t.render_ms;
      }
      if (t.execution_provider) {
        providers.add(t.execution_provider);
      }
    }
    const elapsed = Math.max(0.001, end - j.created_at);
    const etaS =
      j.status === "running" && done > 0
        ? Math.round(((elapsed / done) * (tasks.length - done)) * 10) / 10
        : 0;

    return {
      id: j.id,
      kind: j.kind,
      status: j.status,
      prompt: j.prompt,
      model_id: j.model_id,
      partition_mode: j.partition_mode,
      scheduler_mode: j.scheduler_mode,
      execution_providers: Array.from(providers).sort(),
      done,
      total: tasks.length,
      elapsed_s: Math.round(elapsed * 1000) / 1000,
      eta_s: etaS,
      avg_task_ms: done > 0 ? Math.round((avgTaskMs / done) * 100) / 100 : 0,
      outputs: (JSON.parse(j.outputs_json || "[]") as string[]).sort(),
      params: JSON.parse(j.params_json || "{}"),
      requeued_attempts: tasks.reduce((acc, t) => acc + Math.max(t.attempts - 1, 0), 0),
      per_node: perNode,
      error: j.error,
    };
  }

  metrics() {
    const nodes = this.db.db.prepare("SELECT * FROM nodes").all() as unknown as NodeRow[];
    const jobs = this.db.db.prepare("SELECT * FROM jobs").all() as unknown as JobRow[];
    const taskStats = this.db.db
      .prepare(
        `SELECT
          SUM(CASE WHEN status = 'done' THEN 1 ELSE 0 END) AS done_cnt,
          SUM(CASE WHEN status = 'failed' THEN 1 ELSE 0 END) AS failed_cnt
         FROM tasks`
      )
      .get() as { done_cnt: number | null; failed_cnt: number | null };

    const requeueRow = this.db.db
      .prepare("SELECT COUNT(*) AS cnt FROM task_attempts WHERE status = 'requeued'")
      .get() as { cnt: number };

    const videoFrameRow = this.db.db
      .prepare(
        `SELECT COUNT(*) AS cnt
         FROM tasks t JOIN jobs j ON j.id = t.job_id
         WHERE t.status = 'done' AND j.kind = 'video'`
      )
      .get() as { cnt: number };

    const onlineNodes = nodes.filter((n) => n.online === 1 && n.revoked === 0);
    const activeBusy = onlineNodes.filter((n) => Boolean(n.current_task_id)).length;
    const totalCores = onlineNodes.reduce((acc, n) => {
      const r = JSON.parse(n.resources_json || "{}") as { cpu?: { cores?: number } };
      return acc + (r.cpu?.cores ?? 1);
    }, 0);
    const totalRamMb = onlineNodes.reduce((acc, n) => {
      const r = JSON.parse(n.resources_json || "{}") as { ram_mb?: { total?: number } };
      return acc + (r.ram_mb?.total ?? 0);
    }, 0);

    const totalBusyMs = nodes.reduce((acc, n) => acc + n.busy_ms, 0);
    const doneTasks = Number(taskStats.done_cnt ?? 0);
    const doneImageJobs = jobs.filter((j) => j.kind === "image" && j.status === "done").length;
    const uptimeS = Math.round((Date.now() / 1000 - this.started) * 10) / 10;

    return {
      connected_devices: onlineNodes.length,
      active_workers: activeBusy,
      registered_devices: nodes.length,
      total_cores: totalCores,
      total_ram_mb: totalRamMb,
      running_jobs: jobs.filter((j) => j.status === "running").length,
      completed_jobs: jobs.filter((j) => j.status === "done").length,
      failed_jobs: jobs.filter((j) => j.status === "failed").length,
      cancelled_jobs: jobs.filter((j) => j.status === "cancelled").length,
      successful_tasks: doneTasks,
      failed_tasks: Number(taskStats.failed_cnt ?? 0),
      requeues: Number(requeueRow?.cnt ?? 0),
      generated_frames: Number(videoFrameRow?.cnt ?? 0) + doneImageJobs,
      throughput_tasks_per_min:
        uptimeS > 0 ? Math.round((doneTasks / Math.max(uptimeS / 60, 0.05)) * 100) / 100 : 0,
      compute_hours_reported: Number((totalBusyMs / 3.6e6).toFixed(6)),
      uptime_s: uptimeS,
    };
  }

  status() {
    const nodes = (
      this.db.db.prepare("SELECT * FROM nodes ORDER BY registered_at ASC").all() as unknown as NodeRow[]
    ).map((n) => this.nodeView(n));

    const jobs = (
      this.db.db.prepare("SELECT * FROM jobs ORDER BY created_at DESC LIMIT 30").all() as unknown as JobRow[]
    ).map((j) => this.jobView(j));

    const recentTasks = this.db.db
      .prepare(
        `SELECT ta.id, ta.task_id, ta.job_id, n.name AS node_name, ta.attempt, ta.status, ta.render_ms, ta.error, ta.started_at
         FROM task_attempts ta
         LEFT JOIN nodes n ON n.id = ta.node_id
         ORDER BY ta.id DESC LIMIT 25`
      )
      .all();

    return {
      version: VERSION,
      name: this.name,
      nodes,
      jobs,
      metrics: this.metrics(),
      ai: defaultModelManager.healthCheck(),
      backends: allRegisteredBackends(),
      security: {
        tls_enabled: this.tlsEnabled,
        tls_fingerprint: this.tlsFingerprint,
        active_sessions: this.db.countActiveSessions(),
        rate_limited_requests: this.rateLimiter.blockedCount,
        rejected_auth_requests: this.auth.rejectedAuthCount,
        active_connections: this.concurrencyLimiter.active,
        max_connections: this.concurrencyLimiter.maxConcurrent,
      },
      audit_events: this.db.listAudit(20),
      recent_attempts: recentTasks,
      benchmarks: this.lastBenchmarkSummary,
    };
  }
}

export function createControllerRouter(controller: Controller): Router {
  const router = express.Router();

  router.use(securityHeadersMiddleware());
  router.use(controller.concurrencyLimiter.middleware());
  router.use(controller.rateLimiter.middleware());
  router.use(express.json({ limit: "32mb" }));

  // Malformed JSON error handler
  router.use(
    (err: unknown, _req: Request, res: Response, next: express.NextFunction) => {
      if (err instanceof SyntaxError) {
        return res.status(400).json({ error: "invalid JSON body" });
      }
      if ((err as { type?: string })?.type === "entity.too.large") {
        return res.status(413).json({ error: "request body too large" });
      }
      return next(err);
    }
  );

  // Public dashboard shell (zero secrets embedded in HTML/JS)
  router.get("/", (_req: Request, res: Response) => {
    res.setHeader("Cache-Control", "no-store");
    res.type("text/html; charset=utf-8").send(DASHBOARD_HTML);
  });

  // Minimal public liveness probe
  router.get("/api/health", (_req: Request, res: Response) => {
    res.setHeader("Cache-Control", "no-store");
    res.json({
      ok: true,
      version: VERSION,
      tls_enabled: controller.tlsEnabled,
    });
  });

  // Auth status & session management
  router.get("/api/auth/status", (req: Request, res: Response) => {
    res.setHeader("Cache-Control", "no-store");
    const bearer = getBearer(req);
    res.json({
      setup_required: controller.auth.isSetupRequired(),
      authenticated: controller.auth.verifyAdminBearer(bearer),
      env_managed: controller.auth.hasEnvSecret(),
    });
  });

  router.post("/api/auth/setup", (req: Request, res: Response) => {
    res.setHeader("Cache-Control", "no-store");
    try {
      const token = controller.auth.setupFirstAdmin(
        String(req.body?.passcode ?? ""),
        getClientIp(req)
      );
      return res.json({ token, setup_required: false });
    } catch (e) {
      const msg = e instanceof Error ? e.message : String(e);
      const code = msg.includes("claimed") || msg.includes("environment") ? 409 : 400;
      return res.status(code).json({ error: msg });
    }
  });

  router.post("/api/auth/login", (req: Request, res: Response) => {
    res.setHeader("Cache-Control", "no-store");
    const token = controller.auth.loginAdmin(
      String(req.body?.passcode ?? ""),
      getClientIp(req)
    );
    if (!token) {
      return res.status(401).json({ error: "invalid admin secret" });
    }
    return res.json({ token });
  });

  router.post("/api/auth/logout", (req: Request, res: Response) => {
    res.setHeader("Cache-Control", "no-store");
    controller.auth.logoutSession(getBearer(req), getClientIp(req));
    return res.json({ ok: true });
  });

  const requireAdmin = (req: Request, res: Response, next: express.NextFunction) => {
    const bearer = getBearer(req);
    if (!controller.auth.verifyAdminBearer(bearer)) {
      controller.auth.rejectedAuthCount += 1;
      controller.db.recordAudit("anonymous", getClientIp(req), "admin_access", req.path, "denied");
      res.status(401).json({ error: "authentication required" });
      return;
    }
    next();
  };

  // Authenticated controller & dashboard endpoints
  router.get("/api/status", requireAdmin, (_req: Request, res: Response) => {
    res.setHeader("Cache-Control", "no-store");
    res.json(controller.status());
  });

  router.get("/api/models", requireAdmin, (_req: Request, res: Response) => {
    res.setHeader("Cache-Control", "no-store");
    res.json(defaultModelManager.healthCheck());
  });

  router.post("/api/models/:id/load", requireAdmin, async (req: Request, res: Response) => {
    res.setHeader("Cache-Control", "no-store");
    try {
      const id = String(req.params.id);
      await defaultModelManager.loadOnnxModel(id);
      controller.db.recordAudit("admin", getClientIp(req), "load_model", id, "success");
      return res.json(defaultModelManager.getStatus(id));
    } catch (e) {
      return res.status(400).json({ error: e instanceof Error ? e.message : String(e) });
    }
  });

  router.post("/api/models/:id/unload", requireAdmin, async (req: Request, res: Response) => {
    res.setHeader("Cache-Control", "no-store");
    const id = String(req.params.id);
    const unloaded = await defaultModelManager.unloadModel(id);
    return res.json({ ok: unloaded, model: defaultModelManager.getStatus(id) });
  });

  router.get("/api/audit", requireAdmin, (req: Request, res: Response) => {
    res.setHeader("Cache-Control", "no-store");
    const limit = Math.min(200, Math.max(1, Number(req.query.limit ?? 50)));
    res.json({ events: controller.db.listAudit(limit) });
  });

  router.post("/api/admin/rotate-secret", requireAdmin, (req: Request, res: Response) => {
    res.setHeader("Cache-Control", "no-store");
    const nextWorkerSecret = controller.auth.rotateWorkerSecret(
      typeof req.body?.worker_secret === "string" ? req.body.worker_secret : undefined,
      getClientIp(req)
    );
    return res.json({
      ok: true,
      worker_pairing_secret_preview: `${nextWorkerSecret.slice(0, 4)}...`,
    });
  });

  router.post("/api/admin/nodes/:id/revoke", requireAdmin, (req: Request, res: Response) => {
    res.setHeader("Cache-Control", "no-store");
    const ok = controller.revokeNode(String(req.params.id), getClientIp(req));
    if (!ok) {
      return res.status(404).json({ error: "no such node" });
    }
    return res.json({ ok: true });
  });

  router.get("/api/jobs/:id", requireAdmin, (req: Request, res: Response) => {
    res.setHeader("Cache-Control", "no-store");
    const job = controller.db.db
      .prepare("SELECT * FROM jobs WHERE id = ?")
      .get(String(req.params.id)) as JobRow | undefined;
    if (!job) {
      return res.status(404).json({ error: "no such job" });
    }
    return res.json(controller.jobView(job));
  });

  router.get("/api/jobs/:id/:output", requireAdmin, (req: Request, res: Response) => {
    res.setHeader("Cache-Control", "no-store");
    const job = controller.db.db
      .prepare("SELECT * FROM jobs WHERE id = ?")
      .get(String(req.params.id)) as JobRow | undefined;
    if (!job) {
      return res.status(404).json({ error: "no such job" });
    }
    let name = String(req.params.output);
    if (name === "output") {
      name = job.kind === "image" ? "image" : "gif";
    }
    if (!["image", "gif", "mp4"].includes(name)) {
      return res.status(400).json({ error: "invalid output type" });
    }
    const row = controller.db.db
      .prepare("SELECT mime, data FROM job_outputs WHERE job_id = ? AND name = ?")
      .get(job.id, name) as { mime: string; data: Uint8Array } | undefined;
    if (!row) {
      return res.status(409).json({ error: "output not ready" });
    }
    return res.type(row.mime).send(Buffer.from(row.data));
  });

  router.post("/api/jobs", requireAdmin, (req: Request, res: Response) => {
    res.setHeader("Cache-Control", "no-store");
    try {
      const kind = String(req.body?.kind ?? "");
      const params = (req.body?.params as Record<string, unknown>) ?? {};
      const jobId = controller.submit(kind, params, "admin", getClientIp(req));
      return res.json({ job_id: jobId });
    } catch (e) {
      return res.status(400).json({ error: e instanceof Error ? e.message : String(e) });
    }
  });

  router.post("/api/jobs/:id/cancel", requireAdmin, (req: Request, res: Response) => {
    res.setHeader("Cache-Control", "no-store");
    const outcome = controller.cancelJob(String(req.params.id), "admin", getClientIp(req));
    if (!outcome.found) {
      return res.status(404).json({ error: "no such job" });
    }
    if (!outcome.cancelled) {
      return res.status(409).json({ error: "job is not running" });
    }
    return res.json({ ok: true, status: "cancelled" });
  });

  // Worker protocol routes
  router.post("/api/register", (req: Request, res: Response) => {
    res.setHeader("Cache-Control", "no-store");
    try {
      return res.json(controller.register(req.body ?? {}, getClientIp(req)));
    } catch (e) {
      if (e instanceof AuthError) {
        return res.status(401).json({ error: e.message });
      }
      return res.status(400).json({ error: e instanceof Error ? e.message : String(e) });
    }
  });

  router.post("/api/heartbeat", (req: Request, res: Response) => {
    res.setHeader("Cache-Control", "no-store");
    try {
      const node = controller.authNode(req.body?.node_id, getBearer(req), getClientIp(req));
      return res.json(controller.heartbeat(node, req.body ?? {}));
    } catch (e) {
      if (e instanceof AuthError) {
        return res.status(401).json({ error: e.message });
      }
      return res.status(400).json({ error: e instanceof Error ? e.message : String(e) });
    }
  });

  router.post("/api/poll", async (req: Request, res: Response) => {
    res.setHeader("Cache-Control", "no-store");
    try {
      const node = controller.authNode(req.body?.node_id, getBearer(req), getClientIp(req));
      const result = await controller.poll(node, req.body ?? {});
      return res.json(result);
    } catch (e) {
      if (e instanceof AuthError) {
        return res.status(401).json({ error: e.message });
      }
      return res.status(400).json({ error: e instanceof Error ? e.message : String(e) });
    }
  });

  router.post("/api/result", (req: Request, res: Response) => {
    res.setHeader("Cache-Control", "no-store");
    try {
      const node = controller.authNode(req.body?.node_id, getBearer(req), getClientIp(req));
      return res.json(controller.result(node, req.body ?? {}, getClientIp(req)));
    } catch (e) {
      if (e instanceof AuthError) {
        return res.status(401).json({ error: e.message });
      }
      if (e instanceof ForbiddenError) {
        return res.status(403).json({ error: e.message });
      }
      if (e instanceof ConflictError) {
        return res.status(409).json({ error: e.message });
      }
      return res.status(400).json({ error: e instanceof Error ? e.message : String(e) });
    }
  });

  return router;
}
