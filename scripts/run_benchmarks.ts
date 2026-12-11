import fs from "node:fs";
import http from "node:http";
import os from "node:os";
import path from "node:path";
import express from "express";
import { getBackend } from "../src/backends.ts";
import { Controller, createControllerRouter } from "../src/controller.ts";
import { Worker } from "../src/worker.ts";

interface BenchRecord {
  name: string;
  model: string;
  scheduler: "adaptive" | "lpt";
  workers: number;
  heterogeneous: boolean;
  resolution: string;
  tasks: number;
  single_device_ms: number;
  distributed_ms: number;
  speedup: number;
  efficiency: number;
  per_node: Record<string, number>;
  rss_mb: number;
}

async function runDistributedCase(opts: {
  name: string;
  model: string;
  scheduler: "adaptive" | "lpt";
  workerDelaysMs: number[];
  width: number;
  height: number;
  tiles: number;
}): Promise<BenchRecord> {
  // Measure single-device local baseline
  const backend = getBackend(opts.model === "procedural" ? "procedural" : "onnx");
  const tSingle0 = performance.now();
  await backend.render({
    backend: backend.name,
    model_id: opts.model,
    width: opts.width,
    height: opts.height,
    seed: 11,
  });
  const singleMs = Math.round((performance.now() - tSingle0) * 100) / 100;

  const controller = new Controller({ dbPath: ":memory:", secret: "bench-sec" }).start();
  const app = express();
  app.use(createControllerRouter(controller));
  const server = await new Promise<http.Server>((resolve) => {
    const s = app.listen(0, "127.0.0.1", () => resolve(s));
  });
  const port = (server.address() as { port: number }).port;
  const url = `http://127.0.0.1:${port}`;

  const workers = opts.workerDelaysMs.map((delay, i) =>
    new Worker({
      name: delay > 0 ? `slow-dev-${i + 1}` : `fast-dev-${i + 1}`,
      secret: "bench-sec",
      controllerUrl: url,
      speedPenaltyMs: delay,
      pollWaitS: 0.5,
    }).start()
  );

  // Wait for all workers to pair
  while (controller.metrics().connected_devices < workers.length) {
    await new Promise((r) => setTimeout(r, 30));
  }

  const tDist0 = performance.now();
  const jid = controller.submit("image", {
    width: opts.width,
    height: opts.height,
    tiles: opts.tiles,
    seed: 11,
    model_id: opts.model,
    partition_mode: opts.model === "procedural" ? "tiled_exact" : "tiled_overlap",
    scheduler_mode: opts.scheduler,
  });

  let view;
  while (true) {
    const row = controller.db.db.prepare("SELECT * FROM jobs WHERE id = ?").get(jid) as never;
    view = controller.jobView(row);
    if (view.status !== "running") break;
    await new Promise((r) => setTimeout(r, 20));
  }
  const distMs = Math.round((performance.now() - tDist0) * 100) / 100;

  for (const w of workers) w.stop();
  controller.stop();
  await new Promise<void>((resolve) => server.close(() => resolve()));

  const speedup = Math.round((singleMs / Math.max(distMs, 0.1)) * 1000) / 1000;
  const efficiency = Math.round((speedup / workers.length) * 1000) / 1000;

  return {
    name: opts.name,
    model: opts.model,
    scheduler: opts.scheduler,
    workers: workers.length,
    heterogeneous: opts.workerDelaysMs.some((d) => d > 0),
    resolution: `${opts.width}x${opts.height}`,
    tasks: opts.tiles,
    single_device_ms: singleMs,
    distributed_ms: distMs,
    speedup,
    efficiency,
    per_node: view.per_node,
    rss_mb: Math.round(process.memoryUsage().rss / (1024 * 1024)),
  };
}

async function main() {
  const results: BenchRecord[] = [];
  results.push(
    await runDistributedCase({
      name: "1-worker procedural baseline",
      model: "procedural",
      scheduler: "lpt",
      workerDelaysMs: [0],
      width: 640,
      height: 360,
      tiles: 8,
    })
  );
  results.push(
    await runDistributedCase({
      name: "2-worker homogeneous procedural (LPT)",
      model: "procedural",
      scheduler: "lpt",
      workerDelaysMs: [0, 0],
      width: 640,
      height: 360,
      tiles: 8,
    })
  );
  results.push(
    await runDistributedCase({
      name: "2-worker heterogeneous procedural (LPT baseline)",
      model: "procedural",
      scheduler: "lpt",
      workerDelaysMs: [0, 120],
      width: 640,
      height: 360,
      tiles: 8,
    })
  );
  results.push(
    await runDistributedCase({
      name: "2-worker heterogeneous procedural (Adaptive EWMA)",
      model: "procedural",
      scheduler: "adaptive",
      workerDelaysMs: [0, 120],
      width: 640,
      height: 360,
      tiles: 8,
    })
  );
  results.push(
    await runDistributedCase({
      name: "2-worker ONNX cine-neural-v1 (Adaptive EWMA)",
      model: "cine-neural-v1",
      scheduler: "adaptive",
      workerDelaysMs: [0, 120],
      width: 320,
      height: 180,
      tiles: 4,
    })
  );
  results.push(
    await runDistributedCase({
      name: "3-worker procedural (Adaptive EWMA)",
      model: "procedural",
      scheduler: "adaptive",
      workerDelaysMs: [0, 0, 120],
      width: 960,
      height: 540,
      tiles: 16,
    })
  );

  const report = {
    generated_at: new Date().toISOString(),
    environment: {
      node: process.version,
      platform: os.platform(),
      arch: os.arch(),
      cpu_cores: os.cpus().length,
      total_ram_mb: Math.round(os.totalmem() / (1024 * 1024)),
      note: "All workers execute inside one sandbox host; Speed-up < 1.0 reflects HTTP/PNG serialization overhead on shared CPUs. Energy in Watts is NOT measured.",
    },
    power_watts: null,
    results,
  };

  fs.mkdirSync(path.resolve("docs/evidence"), { recursive: true });
  fs.writeFileSync("docs/evidence/benchmarks_phase2.json", JSON.stringify(report, null, 2));
  console.log(JSON.stringify(report, null, 2));
}

void main();
