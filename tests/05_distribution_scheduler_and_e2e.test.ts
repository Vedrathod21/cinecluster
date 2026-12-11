import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import http from "node:http";
import test from "node:test";
import express from "express";
import { getBackend } from "../src/backends.ts";
import { Controller, createControllerRouter } from "../src/controller.ts";
import { decodePng, encodeRgbPng } from "../src/jobs.ts";
import { pickTaskForNode } from "../src/scheduler.ts";
import { Worker } from "../src/worker.ts";

async function startEnv(opts: ConstructorParameters<typeof Controller>[0] = {}) {
  const controller = new Controller({ dbPath: ":memory:", ...opts }).start();
  const app = express();
  app.use(createControllerRouter(controller));
  const server = await new Promise<http.Server>((resolve) => {
    const s = app.listen(0, "127.0.0.1", () => resolve(s));
  });
  const port = (server.address() as { port: number }).port;
  return {
    controller,
    url: `http://127.0.0.1:${port}`,
    close: async () => {
      controller.stop();
      await new Promise<void>((resolve) => server.close(() => resolve()));
    },
  };
}

async function waitForJob(controller: Controller, jid: string, timeoutMs = 15000) {
  const t0 = Date.now();
  while (Date.now() - t0 < timeoutMs) {
    const row = controller.db.db.prepare("SELECT * FROM jobs WHERE id = ?").get(jid) as never;
    const view = controller.jobView(row);
    if (view.status !== "running") return view;
    await new Promise((r) => setTimeout(r, 40));
  }
  throw new Error(`Timed out waiting for job ${jid}`);
}

test("two workers render distributed procedural PNG bit-identical to single-node render", async () => {
  const srv = await startEnv({ secret: "dist-sec" });
  const w1 = new Worker({ name: "fast-node", secret: "dist-sec", controllerUrl: srv.url }).start();
  const w2 = new Worker({
    name: "slow-node",
    secret: "dist-sec",
    controllerUrl: srv.url,
    speedPenaltyMs: 30,
  }).start();
  try {
    const jid = srv.controller.submit("image", {
      width: 128,
      height: 72,
      tiles: 8,
      seed: 11,
      model_id: "procedural",
      partition_mode: "tiled_exact",
    });
    const job = await waitForJob(srv.controller, jid);
    assert.equal(job.status, "done");
    assert.equal(job.done, 8);

    const outRes = await fetch(`${srv.url}/api/jobs/${jid}/output`, {
      headers: { Authorization: "Bearer dist-sec" },
    });
    assert.equal(outRes.status, 200);
    const distPng = Buffer.from(await outRes.arrayBuffer());
    const distPix = decodePng(distPng);

    const local = await getBackend("procedural").render({ width: 128, height: 72, seed: 11 });
    const localPix = decodePng(encodeRgbPng(local.rgb, 128, 72));
    assert.equal(Buffer.compare(distPix.data, localPix.data), 0);
  } finally {
    w1.stop();
    w2.stop();
    await srv.close();
  }
});

test("distributed ONNX inference job with tiled_overlap produces valid blended PNG", async () => {
  const srv = await startEnv({ secret: "onnx-sec" });
  const w1 = new Worker({ name: "onnx-w1", secret: "onnx-sec", controllerUrl: srv.url }).start();
  const w2 = new Worker({ name: "onnx-w2", secret: "onnx-sec", controllerUrl: srv.url }).start();
  try {
    const jid = srv.controller.submit("image", {
      width: 96,
      height: 64,
      tiles: 4,
      seed: 5,
      model_id: "cine-neural-v1",
      prompt: "celestial violet horizon",
      partition_mode: "tiled_overlap",
      overlap_px: 8,
    });
    const job = await waitForJob(srv.controller, jid);
    assert.equal(job.status, "done");
    assert.deepEqual(job.outputs, ["image"]);

    const outRes = await fetch(`${srv.url}/api/jobs/${jid}/output`, {
      headers: { Authorization: "Bearer onnx-sec" },
    });
    const pix = decodePng(Buffer.from(await outRes.arrayBuffer()));
    assert.equal(pix.width, 96);
    assert.equal(pix.height, 64);
  } finally {
    w1.stop();
    w2.stop();
    await srv.close();
  }
});

test("distributed video job produces valid GIF and temporal coherence metadata", async () => {
  const srv = await startEnv({ secret: "vid-sec" });
  const w1 = new Worker({ name: "vid-w1", secret: "vid-sec", controllerUrl: srv.url }).start();
  try {
    const jid = srv.controller.submit("video", {
      width: 64,
      height: 48,
      frames: 6,
      fps: 12,
      seed: 9,
      model_id: "procedural",
    });
    const job = await waitForJob(srv.controller, jid);
    assert.equal(job.status, "done");
    assert.ok(job.outputs.includes("gif"));
    assert.equal(job.params.temporal_coherence.coherent, true);

    const gifRes = await fetch(`${srv.url}/api/jobs/${jid}/gif`, {
      headers: { Authorization: "Bearer vid-sec" },
    });
    const gifBytes = Buffer.from(await gifRes.arrayBuffer());
    assert.equal(gifBytes.subarray(0, 6).toString("ascii"), "GIF89a");
  } finally {
    w1.stop();
    await srv.close();
  }
});

test("worker crash recovery (drop_result) and thermal/battery gates", async () => {
  const srv = await startEnv({
    secret: "fault-sec",
    leaseS: 0.35,
    thermalLimitC: 75,
    minBatteryPct: 15,
  });

  const healthy = new Worker({ name: "healthy", secret: "fault-sec", controllerUrl: srv.url }).start();
  const crasher = new Worker({
    name: "crasher",
    secret: "fault-sec",
    controllerUrl: srv.url,
    faultMode: "drop_result",
  }).start();
  const hotIgnoringWorker = new Worker({
    name: "hot-node",
    secret: "fault-sec",
    controllerUrl: srv.url,
    faultMode: "ignore_thermal",
    telemetryFn: () => ({ temp_c: 92, battery_pct: 80, charging: true, load: 0.5, ram_available_mb: 2048 }),
  }).start();
  const lowBattWorker = new Worker({
    name: "low-batt-node",
    secret: "fault-sec",
    controllerUrl: srv.url,
    telemetryFn: () => ({ temp_c: 40, battery_pct: 5, charging: false, load: 0.2, ram_available_mb: 2048 }),
  }).start();

  try {
    const jid = srv.controller.submit("image", { width: 64, height: 48, tiles: 4, seed: 2 });
    const job = await waitForJob(srv.controller, jid, 15000);
    assert.equal(job.status, "done");
    // Neither hot-node nor low-batt-node should ever have executed a task
    assert.equal(job.per_node["hot-node"], undefined);
    assert.equal(job.per_node["low-batt-node"], undefined);
    assert.equal(job.per_node["healthy"], 4);
  } finally {
    healthy.stop();
    crasher.stop();
    hotIgnoringWorker.stop();
    lowBattWorker.stop();
    await srv.close();
  }
});

test("adaptive scheduler avoids assigning largest task to slow node when faster idle node exists", () => {
  const slowNode = {
    id: "n_slow",
    name: "slow-phone",
    token_hash: "x",
    token_expires_at: 9e9,
    revoked: 0,
    platform: "android",
    resources_json: '{"cpu":{"cores":2},"ram_mb":{"available":2048}}',
    backends_json: '["procedural"]',
    bench_ms: 80,
    ewma_ms_per_mpix: 5000,
    telemetry_json: "{}",
    last_seen: 1e9,
    online: 1,
    current_task_id: null,
    throttled: 0,
    completed: 5,
    failed: 0,
    busy_ms: 500,
    registered_at: 1,
  };
  const fastNode = {
    ...slowNode,
    id: "n_fast",
    name: "fast-workstation",
    bench_ms: 5,
    ewma_ms_per_mpix: 300,
  };
  const smallTask = {
    id: "t_small",
    job_id: "j1",
    idx: 0,
    payload_json: '{"backend":"procedural","model_id":"procedural"}',
    shape_json: "[64,32]",
    cost: 2048,
    status: "queued",
    node_id: null,
    attempts: 0,
    lease_expires: 0,
    lease_token: null,
    idempotency_key: null,
    result_png: null,
    render_ms: 0,
    error: null,
  };
  const bigTask = { ...smallTask, id: "t_big", idx: 1, cost: 500000 };

  const pickedAdaptive = pickTaskForNode(slowNode, [bigTask, smallTask], [slowNode, fastNode], "adaptive");
  assert.equal(pickedAdaptive?.id, "t_small");

  const pickedLpt = pickTaskForNode(slowNode, [bigTask, smallTask], [slowNode, fastNode], "lpt");
  assert.equal(pickedLpt?.id, "t_big");
});

test("Android/Termux worker --check diagnostics execute cleanly in Python", () => {
  const out = execFileSync("python3", ["android/termux/cinecluster_worker.py", "--check"], {
    encoding: "utf8",
  });
  const parsed = JSON.parse(out) as { python_version: string; platform: string };
  assert.ok(parsed.python_version);
  assert.ok(parsed.platform);
});

test("BLOCKED (hardware-dependent): physical Android phone acceptance over Wi-Fi", { skip: "BLOCKED: No physical Android device connected in container sandbox" }, () => {
  // Reproducible instructions in android/termux/README_TERMUX.md
});
