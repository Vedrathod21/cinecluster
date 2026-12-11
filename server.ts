import fs from "node:fs";
import https from "node:https";
import express from "express";
import { Controller, createControllerRouter } from "./src/controller.ts";
import { DiscoveryResponder } from "./src/discovery.ts";
import { ensureTlsMaterial } from "./src/tls.ts";
import { Worker } from "./src/worker.ts";

const args = new Set(process.argv.slice(2));
const PORT = Number(process.env.PORT ?? 3000);
// Default to localhost unless --expose, CINECLUSTER_EXPOSE=1, or running under managed PORT=3000 preview
const HOST =
  args.has("--expose") ||
  process.env.CINECLUSTER_EXPOSE === "1" ||
  process.env.PORT !== undefined ||
  PORT === 3000
    ? "0.0.0.0"
    : "127.0.0.1";

const IS_VERCEL = Boolean(process.env.VERCEL);
const NAME = process.env.CINECLUSTER_NAME || "cinecluster";
const DB_PATH =
  process.env.CINECLUSTER_DB || (IS_VERCEL ? "/tmp/cinecluster.db" : "data/cinecluster.db");
const WORKER_COUNT = Number(process.env.CINECLUSTER_WORKERS ?? (IS_VERCEL ? 0 : 2));
const TLS_PORT = process.env.CINECLUSTER_TLS_PORT
  ? Number(process.env.CINECLUSTER_TLS_PORT)
  : args.has("--tls")
    ? 3443
    : 0;

const DISCOVER_ENABLED = args.has("--discover") || process.env.CINECLUSTER_DISCOVER === "1";

let tlsMaterial = null;
if (TLS_PORT > 0) {
  tlsMaterial = ensureTlsMaterial("data/tls");
}

const controller = new Controller({
  dbPath: DB_PATH,
  name: NAME,
  tlsEnabled: Boolean(tlsMaterial),
  tlsFingerprint: tlsMaterial?.fingerprintSha256 ?? null,
  rateLimitMax: Math.max(1200, WORKER_COUNT * 600),
}).start();

try {
  if (fs.existsSync("docs/evidence/benchmarks_phase2.json")) {
    controller.setBenchmarkSummary(
      JSON.parse(fs.readFileSync("docs/evidence/benchmarks_phase2.json", "utf8")) as Record<string, unknown>
    );
  }
} catch {
  // ignore unreadable optional benchmark file
}

const app = express();
app.set("trust proxy", 1);
app.use(createControllerRouter(controller));

const workers: Worker[] = [];
let tlsServer: https.Server | null = null;
let discovery: DiscoveryResponder | null = null;

if (DISCOVER_ENABLED) {
  discovery = new DiscoveryResponder({
    name: NAME,
    port: PORT,
    tlsPort: TLS_PORT,
    tlsFingerprint: tlsMaterial?.fingerprintSha256 ?? null,
  });
  void discovery
    .start()
    .then((dp) => {
      console.log(`CINECLUSTER UDP discovery responder listening on udp://0.0.0.0:${dp}`);
    })
    .catch((err) => {
      console.warn(`CINECLUSTER UDP discovery disabled: ${err instanceof Error ? err.message : String(err)}`);
    });
}

const server = IS_VERCEL
  ? null
  : app.listen(PORT, HOST, () => {
  console.log(`CINECLUSTER controller listening on http://${HOST}:${PORT} (db=${DB_PATH})`);
  const workerTargetUrl =
    TLS_PORT > 0 ? `https://127.0.0.1:${TLS_PORT}` : `http://127.0.0.1:${PORT}`;
  const pairingSecret = controller.auth.getWorkerPairingSecret();

  const specs = [
    { name: "laptop-sim", speedPenaltyMs: 0 },
    { name: "phone-sim", speedPenaltyMs: 350 },
  ];
  for (let i = 0; i < WORKER_COUNT; i++) {
    const spec = specs[i] ?? { name: `worker-${i + 1}`, speedPenaltyMs: 0 };
    const w = new Worker({
      name: spec.name,
      secret: pairingSecret,
      controllerUrl: workerTargetUrl,
      speedPenaltyMs: spec.speedPenaltyMs,
      caCertPem: tlsMaterial?.certPem,
      pinnedCertSha256: tlsMaterial?.fingerprintSha256,
    }).start();
    workers.push(w);
  }

  if (WORKER_COUNT > 0) {
    const waitForPair = setInterval(() => {
      const online = controller.metrics().connected_devices;
      const existingJobs = (
        controller.db.db.prepare("SELECT COUNT(*) AS cnt FROM jobs").get() as { cnt: number }
      ).cnt;
      if (online >= Math.min(WORKER_COUNT, 2)) {
        clearInterval(waitForPair);
        if (existingJobs === 0) {
          controller.submit(
            "image",
            {
              width: 640,
              height: 360,
              tiles: 8,
              seed: 11,
              model_id: "procedural",
              partition_mode: "tiled_exact",
              scheduler_mode: "adaptive",
            },
            "bootstrap",
            "127.0.0.1"
          );
          controller.submit(
            "image",
            {
              width: 320,
              height: 180,
              tiles: 4,
              seed: 11,
              model_id: "cine-neural-v1",
              prompt: "cloud dynasty celestial horizon",
              partition_mode: "tiled_overlap",
              scheduler_mode: "adaptive",
            },
            "bootstrap",
            "127.0.0.1"
          );
        }
      }
    }, 150);
    waitForPair.unref();
  }
});

if (tlsMaterial && TLS_PORT > 0) {
  tlsServer = https
    .createServer({ key: tlsMaterial.keyPem, cert: tlsMaterial.certPem }, app)
    .listen(TLS_PORT, HOST, () => {
      console.log(
        `CINECLUSTER TLS listener active on https://${HOST}:${TLS_PORT} (sha256=${tlsMaterial!.fingerprintSha256})`
      );
    });
}

function shutdown() {
  for (const w of workers) {
    w.stop();
  }
  controller.stop();
  discovery?.stop();
  if (tlsServer) {
    tlsServer.close();
  }
  if (server) {
    server.close(() => process.exit(0));
  } else {
    process.exit(0);
  }
}

process.on("SIGINT", shutdown);
process.on("SIGTERM", shutdown);

export default app;
