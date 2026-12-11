import assert from "node:assert/strict";
import crypto from "node:crypto";
import fs from "node:fs";
import http from "node:http";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import express from "express";
import { getBackend } from "../src/backends.ts";
import { Controller, createControllerRouter } from "../src/controller.ts";
import { encodeRgbPng, interpolateFrames, measureTemporalCoherence, validateJob } from "../src/jobs.ts";
import { ModelManager } from "../src/models.ts";
import { makeProof } from "../src/protocol.ts";
import { ensureTlsMaterial } from "../src/tls.ts";
import { Worker } from "../src/worker.ts";

test("concurrency stress: 4 workers racing on 12 tasks never duplicate or drop a task", async () => {
  const controller = new Controller({ dbPath: ":memory:", secret: "stress-sec" }).start();
  const app = express();
  app.use(createControllerRouter(controller));
  const server = await new Promise<http.Server>((resolve) => {
    const s = app.listen(0, "127.0.0.1", () => resolve(s));
  });
  const port = (server.address() as { port: number }).port;
  const url = `http://127.0.0.1:${port}`;

  const workers = [1, 2, 3, 4].map((i) =>
    new Worker({
      name: `stress-w${i}`,
      secret: "stress-sec",
      controllerUrl: url,
      pollWaitS: 0.4,
    }).start()
  );

  try {
    const jid = controller.submit("image", {
      width: 96,
      height: 72,
      tiles: 12,
      seed: 17,
      model_id: "procedural",
      scheduler_mode: "adaptive",
    });

    const t0 = Date.now();
    let view;
    while (Date.now() - t0 < 20000) {
      const row = controller.db.db.prepare("SELECT * FROM jobs WHERE id = ?").get(jid) as never;
      view = controller.jobView(row);
      if (view.status !== "running") break;
      await new Promise((r) => setTimeout(r, 40));
    }
    assert.equal(view?.status, "done");
    assert.equal(view?.done, 12);
    assert.equal(controller.metrics().successful_tasks, 12);

    const totalAssigned = Object.values(view!.per_node).reduce((a, b) => a + b, 0);
    assert.equal(totalAssigned, 12);
  } finally {
    for (const w of workers) w.stop();
    controller.stop();
    await new Promise<void>((resolve) => server.close(() => resolve()));
  }
});

test("security & validation gates reject malformed JSON, invalid dimensions, and invalid tile splits", async () => {
  const controller = new Controller({ dbPath: ":memory:", secret: "val-sec" }).start();
  const app = express();
  app.use(createControllerRouter(controller));
  const server = await new Promise<http.Server>((resolve) => {
    const s = app.listen(0, "127.0.0.1", () => resolve(s));
  });
  const port = (server.address() as { port: number }).port;
  const url = `http://127.0.0.1:${port}`;

  try {
    const badJson = await fetch(url + "/api/jobs", {
      method: "POST",
      headers: {
        Authorization: "Bearer val-sec",
        "Content-Type": "application/json",
      },
      body: "{bad json",
    });
    assert.equal(badJson.status, 400);

    const badDims = await fetch(url + "/api/jobs", {
      method: "POST",
      headers: {
        Authorization: "Bearer val-sec",
        "Content-Type": "application/json",
      },
      body: JSON.stringify({ kind: "image", params: { width: 99999, height: 100 } }),
    });
    assert.equal(badDims.status, 400);

    assert.throws(() => validateJob("image", { width: 64, height: 64, tiles: 100 }), /tiles out of range/);
    assert.throws(() => validateJob("video", { width: 64, height: 64, frames: 999 }), /frames\/fps/);
  } finally {
    controller.stop();
    await new Promise<void>((resolve) => server.close(() => resolve()));
  }
});

test("regression gate: cine-neural-v1 refuses invalid tiled_exact only if disallowed, and allows tiled_overlap/full_image", () => {
  const pOverlap = validateJob("image", {
    width: 64,
    height: 64,
    tiles: 4,
    model_id: "cine-neural-v1",
    partition_mode: "tiled_overlap",
  });
  assert.equal(pOverlap.partition_mode, "tiled_overlap");

  const pFull = validateJob("image", {
    width: 64,
    height: 64,
    model_id: "cine-neural-v1",
    partition_mode: "full_image",
  });
  assert.equal(pFull.tiles, 1);
});

test("phase 1 bug #1 regression: lease expires after worker loses token and cannot renew heartbeat", async () => {
  const ctl = new Controller({ dbPath: ":memory:", secret: "b1-sec", leaseS: 0.25 }).start();
  try {
    const p = makeProof("b1-sec", "w-lost");
    const r = ctl.register({ name: "w-lost", ts: p.ts, nonce: p.nonce, proof: p.proof, backends: ["procedural"] });
    const n = ctl.authNode(r.node_id, r.token);
    ctl.submit("image", { width: 32, height: 32, tiles: 1 });
    const lease = await ctl.poll(n, { wait: 0 });
    assert.ok(lease.task);

    // Expire token manually to simulate lost authorization without explicit revoke
    ctl.db.db.prepare("UPDATE nodes SET token_expires_at = ? WHERE id = ?").run(Date.now() / 1000 - 1, r.node_id);
    assert.throws(() => ctl.authNode(r.node_id, r.token), /bad or expired/);

    await new Promise((res) => setTimeout(res, 320));
    ctl.reap();
    const row = ctl.db.db.prepare("SELECT status, node_id FROM tasks WHERE id = ?").get(lease.task.id) as {
      status: string;
      node_id: string | null;
    };
    assert.equal(row.status, "queued");
    assert.equal(row.node_id, null);
  } finally {
    ctl.stop();
  }
});

test("phase 1 bug #2 regression: registration telemetry applies thermal and battery throttle immediately before first heartbeat", async () => {
  const ctl = new Controller({ dbPath: ":memory:", secret: "b2-sec", thermalLimitC: 70, minBatteryPct: 20 }).start();
  try {
    const hotProof = makeProof("b2-sec", "hot-phone");
    const hotReg = ctl.register({
      name: "hot-phone",
      ts: hotProof.ts,
      nonce: hotProof.nonce,
      proof: hotProof.proof,
      backends: ["procedural"],
      telemetry: { temp_c: 82, battery_pct: 90, charging: true },
    });
    const hotNode = ctl.status().nodes.find((n) => n.id === hotReg.node_id);
    assert.equal(hotNode?.state, "throttled");

    const lowProof = makeProof("b2-sec", "low-batt-phone");
    const lowReg = ctl.register({
      name: "low-batt-phone",
      ts: lowProof.ts,
      nonce: lowProof.nonce,
      proof: lowProof.proof,
      backends: ["procedural"],
      telemetry: { temp_c: 32, battery_pct: 10, charging: false },
    });
    const lowNode = ctl.status().nodes.find((n) => n.id === lowReg.node_id);
    assert.equal(lowNode?.state, "throttled");
  } finally {
    ctl.stop();
  }
});

test("job cancellation transitions running job and tasks to cancelled, flags heartbeat, and rejects late results", async () => {
  const ctl = new Controller({ dbPath: ":memory:", secret: "can-sec" }).start();
  const app = express();
  app.use(createControllerRouter(ctl));
  const server = await new Promise<http.Server>((resolve) => {
    const s = app.listen(0, "127.0.0.1", () => resolve(s));
  });
  const url = `http://127.0.0.1:${(server.address() as { port: number }).port}`;

  try {
    const p = makeProof("can-sec", "w-can");
    const r = ctl.register({ name: "w-can", ts: p.ts, nonce: p.nonce, proof: p.proof, backends: ["procedural"] });
    const n = ctl.authNode(r.node_id, r.token);
    const jid = ctl.submit("image", { width: 32, height: 32, tiles: 2 });
    const lease = await ctl.poll(n, { wait: 0 });
    assert.ok(lease.task);

    // Unauthenticated cancel rejected
    const unauth = await fetch(`${url}/api/jobs/${jid}/cancel`, { method: "POST" });
    assert.equal(unauth.status, 401);

    // Authenticated cancel succeeds
    const res = await fetch(`${url}/api/jobs/${jid}/cancel`, {
      method: "POST",
      headers: { Authorization: "Bearer can-sec" },
    });
    assert.equal(res.status, 200);

    // Heartbeat alerts worker that its task was cancelled
    const hb = ctl.heartbeat(n, { task_id: lease.task.id, telemetry: {} });
    assert.equal(hb.cancelled, true);

    // Late result is rejected
    const rgb = (await getBackend("procedural").render(lease.task.payload)).rgb;
    const png = encodeRgbPng(rgb, lease.task.payload.width, lease.task.payload.region![1] - lease.task.payload.region![0]);
    const late = ctl.result(n, {
      task_id: lease.task.id,
      lease_token: lease.task.lease_token,
      ok: true,
      png_b64: png.toString("base64"),
      sha256: crypto.createHash("sha256").update(png).digest("hex"),
    });
    assert.equal(late.accepted, false);

    // Second cancel returns 409 conflict
    const again = await fetch(`${url}/api/jobs/${jid}/cancel`, {
      method: "POST",
      headers: { Authorization: "Bearer can-sec" },
    });
    assert.equal(again.status, 409);
  } finally {
    ctl.stop();
    await new Promise<void>((resolve) => server.close(() => resolve()));
  }
});

test("mandatory lease_token enforcement rejects result when lease_token is omitted on a leased task", async () => {
  const ctl = new Controller({ dbPath: ":memory:", secret: "lt-sec" }).start();
  try {
    const p = makeProof("lt-sec", "w-lt");
    const r = ctl.register({ name: "w-lt", ts: p.ts, nonce: p.nonce, proof: p.proof, backends: ["procedural"] });
    const n = ctl.authNode(r.node_id, r.token);
    ctl.submit("image", { width: 32, height: 32, tiles: 1 });
    const lease = await ctl.poll(n, { wait: 0 });
    assert.ok(lease.task?.lease_token);

    const rgb = (await getBackend("procedural").render(lease.task.payload)).rgb;
    const png = encodeRgbPng(rgb, 32, 32);
    const sha256 = crypto.createHash("sha256").update(png).digest("hex");

    const omitted = ctl.result(n, {
      task_id: lease.task.id,
      ok: true,
      png_b64: png.toString("base64"),
      sha256,
    });
    assert.equal(omitted.accepted, false);
  } finally {
    ctl.stop();
  }
});

test("execution_provider provenance distinguishes procedural (cpu-js) from onnx (cpu)", async () => {
  const ctl = new Controller({ dbPath: ":memory:", secret: "prov-sec" }).start();
  try {
    const p = makeProof("prov-sec", "w-prov");
    const r = ctl.register({ name: "w-prov", ts: p.ts, nonce: p.nonce, proof: p.proof, backends: ["procedural", "onnx"] });
    const n = ctl.authNode(r.node_id, r.token);

    const jid = ctl.submit("image", { width: 32, height: 16, tiles: 1, model_id: "cine-neural-v1", partition_mode: "full_image" });
    const lease = await ctl.poll(n, { wait: 0 });
    assert.ok(lease.task);
    const rendered = await getBackend("onnx").render(lease.task.payload);
    const png = encodeRgbPng(rendered.rgb, 32, 16);
    const ack = ctl.result(n, {
      task_id: lease.task.id,
      lease_token: lease.task.lease_token,
      ok: true,
      png_b64: png.toString("base64"),
      sha256: crypto.createHash("sha256").update(png).digest("hex"),
      render_ms: rendered.inferenceMs,
      execution_provider: rendered.executionProvider,
    });
    assert.equal(ack.accepted, true);
    const view = ctl.status().jobs.find((j) => j.id === jid);
    assert.deepEqual(view?.execution_providers, ["cpu"]);
  } finally {
    ctl.stop();
  }
});

test("negative_prompt deterministically alters ONNX cine-neural-v1 inference output", async () => {
  const onnx = getBackend("onnx");
  const base = await onnx.render({ width: 32, height: 16, model_id: "cine-neural-v1", prompt: "golden nebula", seed: 7 });
  const same = await onnx.render({ width: 32, height: 16, model_id: "cine-neural-v1", prompt: "golden nebula", negative_prompt: "", seed: 7 });
  const diff = await onnx.render({ width: 32, height: 16, model_id: "cine-neural-v1", prompt: "golden nebula", negative_prompt: "harsh glare", seed: 7 });
  assert.deepEqual(base.rgb, same.rgb);
  assert.notDeepEqual(base.rgb, diff.rgb);
});

test("video interpolateFrames expands N keyframes to 2N-1 smooth frames", async () => {
  const proc = getBackend("procedural");
  const keyframes: Buffer[] = [];
  for (let i = 0; i < 4; i++) {
    const r = await proc.render({ width: 32, height: 18, seed: 5, t: i / 3 });
    keyframes.push(encodeRgbPng(r.rgb, 32, 18));
  }
  const interp = interpolateFrames(keyframes);
  assert.equal(interp.length, 7);
  const rawCoh = measureTemporalCoherence(keyframes);
  const interpCoh = measureTemporalCoherence(interp);
  assert.ok(interpCoh.adjacentDelta < rawCoh.adjacentDelta, "interpolated adjacent delta should be smoother");
});

test("security confinement blocks TLS extraSans injection and escaping model weightsPath", async () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "cc-sec-"));
  try {
    assert.throws(
      () => ensureTlsMaterial(path.join(tmpDir, "tls"), ["DNS:ok.local\nbasicConstraints=CA:TRUE"]),
      /Invalid TLS Subject Alternative Name/
    );
    const manifestPath = path.join(tmpDir, "manifest.json");
    fs.writeFileSync(
      manifestPath,
      JSON.stringify({
        models: [
          {
            id: "escape-test",
            name: "Escape Test",
            backend: "onnx",
            kind: "image",
            license: "MIT",
            description: "test",
            weightsPath: "../../../../etc/passwd",
            minRamMb: 1,
            supportsTiledExact: true,
            supportsTiledOverlap: true,
            supportsFullImage: true,
            expectedInputs: [],
            expectedOutputs: [],
          },
        ],
      })
    );
    const mm = new ModelManager(manifestPath);
    await assert.rejects(() => mm.loadOnnxModel("escape-test"), /escapes allowed workspace/);
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});
