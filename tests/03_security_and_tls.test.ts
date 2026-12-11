import assert from "node:assert/strict";
import fs from "node:fs";
import http from "node:http";
import https from "node:https";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import express from "express";
import { Controller, createControllerRouter } from "../src/controller.ts";
import { makeProof } from "../src/protocol.ts";
import { ensureTlsMaterial, verifyPinnedCertificate } from "../src/tls.ts";
import { Worker } from "../src/worker.ts";

async function startTestApp(opts: ConstructorParameters<typeof Controller>[0] = {}) {
  const controller = new Controller({ dbPath: ":memory:", ...opts }).start();
  const app = express();
  app.use(createControllerRouter(controller));
  const server = await new Promise<http.Server>((resolve) => {
    const s = app.listen(0, "127.0.0.1", () => resolve(s));
  });
  const addr = server.address() as { port: number };
  return {
    controller,
    app,
    server,
    url: `http://127.0.0.1:${addr.port}`,
    close: async () => {
      controller.stop();
      await new Promise<void>((resolve) => server.close(() => resolve()));
    },
  };
}

test("unauthenticated access to status, jobs, outputs, models, and audit is rejected (401)", async () => {
  const srv = await startTestApp({ secret: "audit-secret-123" });
  try {
    for (const p of ["/api/status", "/api/models", "/api/audit", "/api/jobs/job_1"]) {
      const r = await fetch(srv.url + p);
      assert.equal(r.status, 401, `expected 401 on GET ${p}`);
    }
    const postJob = await fetch(srv.url + "/api/jobs", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ kind: "image", params: {} }),
    });
    assert.equal(postJob.status, 401);

    // Public health check works and dashboard HTML never leaks secret
    const health = await fetch(srv.url + "/api/health");
    assert.equal(health.status, 200);
    const html = await (await fetch(srv.url + "/")).text();
    assert.ok(!html.includes("audit-secret-123"));
    assert.ok(html.includes("CINECLUSTER"));
  } finally {
    await srv.close();
  }
});

test("first-run admin setup claims scrypt passcode once and supports login/logout", async () => {
  // Explicitly clear env secret to test interactive first-run setup
  const prev = process.env.CINECLUSTER_SECRET;
  delete process.env.CINECLUSTER_SECRET;
  const srv = await startTestApp({ secret: "" });
  try {
    const st1 = await (await fetch(srv.url + "/api/auth/status")).json();
    assert.equal(st1.setup_required, true);
    assert.equal(st1.authenticated, false);

    // Reject weak passcode
    const weak = await fetch(srv.url + "/api/auth/setup", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ passcode: "123" }),
    });
    assert.equal(weak.status, 400);

    // Claim admin passcode
    const setup = await fetch(srv.url + "/api/auth/setup", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ passcode: "DynastyPass#2026" }),
    });
    assert.equal(setup.status, 200);
    const { token } = (await setup.json()) as { token: string };
    assert.ok(token.length >= 32);

    // Second setup attempt must be rejected (409)
    const setup2 = await fetch(srv.url + "/api/auth/setup", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ passcode: "Attacker#2026" }),
    });
    assert.equal(setup2.status, 409);

    // Token works on protected endpoint
    const authed = await fetch(srv.url + "/api/status", {
      headers: { Authorization: `Bearer ${token}` },
    });
    assert.equal(authed.status, 200);

    // Logout revokes token
    await fetch(srv.url + "/api/auth/logout", {
      method: "POST",
      headers: { Authorization: `Bearer ${token}` },
    });
    const afterLogout = await fetch(srv.url + "/api/status", {
      headers: { Authorization: `Bearer ${token}` },
    });
    assert.equal(afterLogout.status, 401);

    // Re-login with claimed passcode succeeds
    const login = await fetch(srv.url + "/api/auth/login", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ passcode: "DynastyPass#2026" }),
    });
    assert.equal(login.status, 200);
  } finally {
    await srv.close();
    if (prev !== undefined) process.env.CINECLUSTER_SECRET = prev;
  }
});

test("replay nonce protection rejects replayed /api/register requests", async () => {
  const srv = await startTestApp({ secret: "replay-secret", requireNonce: true });
  try {
    const { ts, nonce, proof } = makeProof("replay-secret", "node-x");
    const r1 = await fetch(srv.url + "/api/register", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ name: "node-x", ts, nonce, proof }),
    });
    assert.equal(r1.status, 200);

    const r2 = await fetch(srv.url + "/api/register", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ name: "node-x", ts, nonce, proof }),
    });
    assert.equal(r2.status, 401);
  } finally {
    await srv.close();
  }
});

test("per-IP rate limiter returns 429 when threshold is exceeded", async () => {
  const srv = await startTestApp({ secret: "rl-secret", rateLimitMax: 5 });
  try {
    const statuses: number[] = [];
    for (let i = 0; i < 7; i++) {
      const r = await fetch(srv.url + "/api/health");
      statuses.push(r.status);
    }
    assert.ok(statuses.slice(0, 5).every((s) => s === 200));
    assert.equal(statuses[5], 429);
    assert.equal(statuses[6], 429);
  } finally {
    await srv.close();
  }
});

test("node token revocation immediately invalidates node and requeues leased task", async () => {
  const srv = await startTestApp({ secret: "rev-secret" });
  try {
    const { ts, nonce, proof } = makeProof("rev-secret", "rogue-node");
    const reg = await (
      await fetch(srv.url + "/api/register", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          name: "rogue-node",
          ts,
          nonce,
          proof,
          backends: ["procedural"],
        }),
      })
    ).json() as { node_id: string; token: string };

    const jid = srv.controller.submit("image", { width: 32, height: 32, tiles: 2 });
    const poll = await (
      await fetch(srv.url + "/api/poll", {
        method: "POST",
        headers: {
          Authorization: `Bearer ${reg.token}`,
          "Content-Type": "application/json",
        },
        body: JSON.stringify({ node_id: reg.node_id, wait: 0 }),
      })
    ).json() as { task: { id: string } };
    assert.ok(poll.task);

    const rev = await fetch(`${srv.url}/api/admin/nodes/${reg.node_id}/revoke`, {
      method: "POST",
      headers: { Authorization: "Bearer rev-secret" },
    });
    assert.equal(rev.status, 200);

    // Revoked token is rejected (401)
    const pollAfter = await fetch(srv.url + "/api/poll", {
      method: "POST",
      headers: {
        Authorization: `Bearer ${reg.token}`,
        "Content-Type": "application/json",
      },
      body: JSON.stringify({ node_id: reg.node_id, wait: 0 }),
    });
    assert.equal(pollAfter.status, 401);

    // Abandoned task was requeued
    const taskRow = srv.controller.db.db
      .prepare("SELECT status FROM tasks WHERE id = ?")
      .get(poll.task.id) as { status: string };
    assert.equal(taskRow.status, "queued");
    assert.ok(jid);
  } finally {
    await srv.close();
  }
});

test("authenticated TLS transport with SHA-256 certificate pinning accepts valid pin and rejects wrong pin", async () => {
  const tlsDir = fs.mkdtempSync(path.join(os.tmpdir(), "cc-tls-"));
  const tls = ensureTlsMaterial(tlsDir);
  const controller = new Controller({
    dbPath: ":memory:",
    secret: "tls-secret",
    tlsEnabled: true,
    tlsFingerprint: tls.fingerprintSha256,
  }).start();

  const app = express();
  app.use(createControllerRouter(controller));
  const httpsServer = await new Promise<https.Server>((resolve) => {
    const s = https
      .createServer({ key: tls.keyPem, cert: tls.certPem }, app)
      .listen(0, "127.0.0.1", () => resolve(s));
  });
  const port = (httpsServer.address() as { port: number }).port;
  const httpsUrl = `https://127.0.0.1:${port}`;

  const goodWorker = new Worker({
    name: "tls-worker-ok",
    secret: "tls-secret",
    controllerUrl: httpsUrl,
    caCertPem: tls.certPem,
    pinnedCertSha256: tls.fingerprintSha256,
  });
  const badPinWorker = new Worker({
    name: "tls-worker-bad-pin",
    secret: "tls-secret",
    controllerUrl: httpsUrl,
    caCertPem: tls.certPem,
    pinnedCertSha256: "0".repeat(64),
  });

  try {
    await goodWorker.connect();
    assert.ok(goodWorker.nodeId);

    await assert.rejects(() => badPinWorker.connect(), /pin mismatch/i);
    assert.equal(
      verifyPinnedCertificate(
        Buffer.from(tls.certPem), // sanity check negative case
        tls.fingerprintSha256
      ),
      false
    );
  } finally {
    goodWorker.stop();
    badPinWorker.stop();
    controller.stop();
    await new Promise<void>((resolve) => httpsServer.close(() => resolve()));
    fs.rmSync(tlsDir, { recursive: true, force: true });
  }
});
