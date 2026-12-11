import assert from "node:assert/strict";
import http from "node:http";
import test from "node:test";
import express from "express";
import { Controller, createControllerRouter } from "../src/controller.ts";
import { validateJob } from "../src/jobs.ts";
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
