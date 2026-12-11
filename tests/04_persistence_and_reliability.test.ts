import assert from "node:assert/strict";
import crypto from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import { getBackend } from "../src/backends.ts";
import { Controller } from "../src/controller.ts";
import { encodeRgbPng } from "../src/jobs.ts";
import { makeProof } from "../src/protocol.ts";

test("SQLite persistence survives controller restart and recovers jobs, outputs, and expired leases", async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "cc-persist-"));
  const dbPath = path.join(dir, "cluster.db");

  let ctl = new Controller({ dbPath, secret: "persist-sec", leaseS: 0.3 }).start();
  const { ts, nonce, proof } = makeProof("persist-sec", "node-p");
  const reg = ctl.register({
    name: "node-p",
    ts,
    nonce,
    proof,
    backends: ["procedural"],
  });
  const nodeRow = ctl.authNode(reg.node_id, reg.token);

  const jid = ctl.submit("image", { width: 32, height: 32, tiles: 2, seed: 3 });
  const polled = await ctl.poll(nodeRow, { wait: 0 });
  assert.ok(polled.task);

  // Stop controller mid-job (simulating crash/restart)
  ctl.stop();

  // Wait past leaseS so lease expires during downtime
  await new Promise((r) => setTimeout(r, 380));

  // Restart new Controller on the same SQLite DB
  ctl = new Controller({ dbPath, secret: "persist-sec", leaseS: 5.0 }).start();
  try {
    const view = ctl.status();
    assert.equal(view.jobs.length, 1);
    assert.equal(view.jobs[0].id, jid);
    assert.equal(view.jobs[0].status, "running");

    // Expired lease was atomically recovered back to queued
    const tasks = ctl.db.db
      .prepare("SELECT status FROM tasks WHERE job_id = ?")
      .all(jid) as Array<{ status: string }>;
    assert.equal(tasks.filter((t) => t.status === "queued").length, 2);
  } finally {
    ctl.stop();
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test("concurrency & lease safeguards: stale results, mismatched heartbeats, and duplicate results are rejected", async () => {
  const ctl = new Controller({ dbPath: ":memory:", secret: "race-sec", leaseS: 0.4 }).start();
  try {
    const p1 = makeProof("race-sec", "w1");
    const r1 = ctl.register({
      name: "w1",
      ts: p1.ts,
      nonce: p1.nonce,
      proof: p1.proof,
      backends: ["procedural"],
    });
    const n1 = ctl.authNode(r1.node_id, r1.token);

    const p2 = makeProof("race-sec", "w2");
    const r2 = ctl.register({
      name: "w2",
      ts: p2.ts,
      nonce: p2.nonce,
      proof: p2.proof,
      backends: ["procedural"],
    });
    const n2 = ctl.authNode(r2.node_id, r2.token);

    const jid = ctl.submit("image", { width: 32, height: 32, tiles: 1, seed: 1 });
    const lease1 = await ctl.poll(n1, { wait: 0 });
    assert.ok(lease1.task);
    const taskId = lease1.task.id;

    // Safeguard 1: Heartbeat with WRONG task_id must NOT extend lease
    ctl.heartbeat(n1, { task_id: "t_bogus", telemetry: {} });
    await new Promise((r) => setTimeout(r, 480));
    ctl.reap();

    // Safeguard 4: Now task was requeued and w2 can lease it
    const lease2 = await ctl.poll(n2, { wait: 0 });
    assert.ok(lease2.task);
    assert.equal(lease2.task.id, taskId);

    // Render valid PNG for task
    const b = getBackend("procedural");
    const rgb = (await b.render(lease2.task.payload)).rgb;
    const png = encodeRgbPng(rgb, 32, 32);
    const sha256 = crypto.createHash("sha256").update(png).digest("hex");

    // Safeguard 6: Stale result from w1 MUST be rejected
    const staleRes = ctl.result(n1, {
      task_id: taskId,
      lease_token: lease1.task.lease_token,
      ok: true,
      png_b64: png.toString("base64"),
      sha256,
      render_ms: 5,
    });
    assert.equal(staleRes.accepted, false);

    // Valid result from w2 is accepted
    const goodRes = ctl.result(n2, {
      task_id: taskId,
      lease_token: lease2.task.lease_token,
      idempotency_key: "idem-1",
      ok: true,
      png_b64: png.toString("base64"),
      sha256,
      render_ms: 5,
    });
    assert.equal(goodRes.accepted, true);

    // Duplicate result must be rejected and counters must not inflate
    const dupRes = ctl.result(n2, {
      task_id: taskId,
      lease_token: lease2.task.lease_token,
      idempotency_key: "idem-1",
      ok: true,
      png_b64: png.toString("base64"),
      sha256,
      render_ms: 5,
    });
    assert.equal(dupRes.accepted, false);

    // Safeguard 5: Completed task never re-queues
    ctl.reap();
    const row = ctl.db.db.prepare("SELECT status FROM tasks WHERE id = ?").get(taskId) as {
      status: string;
    };
    assert.equal(row.status, "done");
    assert.equal(ctl.metrics().successful_tasks, 1);
    assert.ok(jid);
  } finally {
    ctl.stop();
  }
});

test("re-registration invalidates old token and requeues abandoned in-flight task", async () => {
  const ctl = new Controller({ dbPath: ":memory:", secret: "reg-sec" }).start();
  try {
    const p1 = makeProof("reg-sec", "w-rejoin");
    const r1 = ctl.register({
      name: "w-rejoin",
      ts: p1.ts,
      nonce: p1.nonce,
      proof: p1.proof,
      backends: ["procedural"],
    });
    const n1 = ctl.authNode(r1.node_id, r1.token);
    ctl.submit("image", { width: 32, height: 32, tiles: 1 });
    const lease = await ctl.poll(n1, { wait: 0 });
    assert.ok(lease.task);

    // Re-register same worker name
    const p2 = makeProof("reg-sec", "w-rejoin");
    const r2 = ctl.register({
      name: "w-rejoin",
      ts: p2.ts,
      nonce: p2.nonce,
      proof: p2.proof,
      backends: ["procedural"],
    });
    assert.equal(r2.node_id, r1.node_id);
    assert.notEqual(r2.token, r1.token);

    // Old token invalidated (Safeguard 2)
    assert.throws(() => ctl.authNode(r1.node_id, r1.token), /bad or expired/);

    // Task was requeued
    const taskRow = ctl.db.db
      .prepare("SELECT status FROM tasks WHERE id = ?")
      .get(lease.task.id) as { status: string };
    assert.equal(taskRow.status, "queued");
  } finally {
    ctl.stop();
  }
});

test("bounded retries fail job after maxAttempts and corrupt payloads are rejected", async () => {
  const ctl = new Controller({ dbPath: ":memory:", secret: "fail-sec", maxAttempts: 3 }).start();
  try {
    const p = makeProof("fail-sec", "w-err");
    const r = ctl.register({
      name: "w-err",
      ts: p.ts,
      nonce: p.nonce,
      proof: p.proof,
      backends: ["procedural"],
    });
    const n = ctl.authNode(r.node_id, r.token);
    const jid = ctl.submit("image", { width: 32, height: 32, tiles: 1 });

    // 1st attempt: corrupt sha256
    const l1 = await ctl.poll(n, { wait: 0 });
    const bad1 = ctl.result(n, {
      task_id: l1.task!.id,
      lease_token: l1.task!.lease_token,
      ok: true,
      png_b64: Buffer.from("not-a-png").toString("base64"),
      sha256: "deadbeef",
    });
    assert.equal(bad1.accepted, false);

    // 2nd and 3rd attempts: worker error
    for (let i = 0; i < 2; i++) {
      const l = await ctl.poll(n, { wait: 0 });
      assert.ok(l.task);
      ctl.result(n, {
        task_id: l.task.id,
        lease_token: l.task.lease_token,
        ok: false,
        error: "oom",
      });
    }

    const job = ctl.jobView(
      ctl.db.db.prepare("SELECT * FROM jobs WHERE id = ?").get(jid) as never
    );
    assert.equal(job.status, "failed");
    assert.equal(ctl.metrics().failed_tasks, 1);
  } finally {
    ctl.stop();
  }
});
