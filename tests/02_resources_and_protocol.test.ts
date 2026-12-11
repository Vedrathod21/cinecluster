import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import {
  buildAnnouncement,
  discoverControllers,
  DiscoveryResponder,
  parseAnnouncement,
} from "../src/discovery.ts";
import {
  hashPasswordScrypt,
  makeProof,
  verifyPasswordScrypt,
  verifyProof,
} from "../src/protocol.ts";
import {
  battery,
  cpuInfo,
  detectPlatform,
  gpus,
  ramMb,
  readTelemetry,
  temperatureC,
} from "../src/resources.ts";

test("fake sysfs and procfs hardware probes parse accurately and return null when absent", () => {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "cc-sys-"));
  try {
    fs.mkdirSync(path.join(tmp, "proc"), { recursive: true });
    fs.writeFileSync(path.join(tmp, "proc/cpuinfo"), "model name\t: ARM Cortex-A78\n");
    fs.writeFileSync(
      path.join(tmp, "proc/meminfo"),
      "MemTotal:        8192000 kB\nMemAvailable:    4096000 kB\n"
    );
    fs.mkdirSync(path.join(tmp, "sys/class/thermal/thermal_zone0"), { recursive: true });
    fs.mkdirSync(path.join(tmp, "sys/class/thermal/thermal_zone1"), { recursive: true });
    fs.writeFileSync(path.join(tmp, "sys/class/thermal/thermal_zone0/temp"), "48000\n");
    fs.writeFileSync(path.join(tmp, "sys/class/thermal/thermal_zone1/temp"), "63500\n");

    fs.mkdirSync(path.join(tmp, "sys/class/power_supply/BAT0"), { recursive: true });
    fs.writeFileSync(path.join(tmp, "sys/class/power_supply/BAT0/capacity"), "72\n");
    fs.writeFileSync(path.join(tmp, "sys/class/power_supply/BAT0/status"), "Discharging\n");

    fs.mkdirSync(path.join(tmp, "sys/class/drm/card0/device"), { recursive: true });
    fs.writeFileSync(path.join(tmp, "sys/class/drm/card0/device/vendor"), "0x10de\n");

    assert.equal(cpuInfo(tmp).model, "ARM Cortex-A78");
    assert.deepEqual(ramMb(tmp), { total: 8000, available: 4000 });
    assert.equal(temperatureC(tmp), 63.5);
    assert.deepEqual(battery(tmp), { pct: 72, charging: false });
    assert.deepEqual(gpus(tmp), ["drm-vendor:0x10de"]);
    const tel = readTelemetry(tmp);
    assert.equal(tel.temp_c, 63.5);
    assert.equal(tel.battery_pct, 72);

    const empty = fs.mkdtempSync(path.join(os.tmpdir(), "cc-empty-"));
    assert.equal(temperatureC(empty), null);
    assert.deepEqual(battery(empty), { pct: null, charging: null });
    assert.deepEqual(gpus(empty), []);
    fs.rmSync(empty, { recursive: true, force: true });
  } finally {
    fs.rmSync(tmp, { recursive: true, force: true });
  }
});

test("detectPlatform recognizes Android Termux environment", () => {
  assert.equal(detectPlatform({ ANDROID_ROOT: "/system" }), "android-termux");
  assert.equal(
    detectPlatform({ PREFIX: "/data/data/com.termux/files/usr" }),
    "android-termux"
  );
});

test("HMAC proof verification rejects wrong secret, tampered name, and stale timestamps", () => {
  const { ts, nonce, proof } = makeProof("top-secret", "worker-a", 1000, "nonce-1");
  assert.equal(verifyProof("top-secret", "worker-a", ts, proof, 1010, nonce), true);
  assert.equal(verifyProof("wrong-secret", "worker-a", ts, proof, 1010, nonce), false);
  assert.equal(verifyProof("top-secret", "worker-b", ts, proof, 1010, nonce), false);
  assert.equal(verifyProof("top-secret", "worker-a", ts, proof, 1200, nonce), false);
});

test("scrypt passcode hashing and verification", () => {
  const hashed = hashPasswordScrypt("Dynasty!2026");
  assert.ok(hashed.startsWith("scrypt:"));
  assert.equal(verifyPasswordScrypt("Dynasty!2026", hashed), true);
  assert.equal(verifyPasswordScrypt("wrong-password", hashed), false);
});

test("LAN discovery announcements exclude secrets and reject malformed frames", () => {
  const ann = buildAnnouncement({ name: "studio-host", port: 3000, tlsPort: 3443, tlsFingerprint: "abc123" });
  const raw = JSON.stringify(ann);
  assert.ok(!raw.includes("secret") && !raw.includes("token"));

  const parsed = parseAnnouncement(raw, "192.168.1.42");
  assert.equal(parsed?.url, "https://192.168.1.42:3443");
  assert.equal(parsed?.tls_fingerprint, "abc123");

  assert.equal(parseAnnouncement('{"magic":"WRONG","protocol":2,"name":"x","port":3000}', "10.0.0.1"), null);
  assert.equal(parseAnnouncement("not-json", "10.0.0.1"), null);
});

test("UDP DiscoveryResponder replies to CINECLUSTER/2:DISCOVER probe over loopback", async () => {
  const responder = new DiscoveryResponder({
    name: "loopback-ctl",
    port: 3000,
    discoveryPort: 0,
    bindAddress: "127.0.0.1",
  });
  const boundPort = await responder.start();
  try {
    const found = await discoverControllers({
      discoveryPort: boundPort,
      targetAddress: "127.0.0.1",
      timeoutMs: 400,
    });
    assert.equal(found.length, 1);
    assert.equal(found[0].name, "loopback-ctl");
    assert.equal(found[0].url, "http://127.0.0.1:3000");
  } finally {
    responder.stop();
  }
});
