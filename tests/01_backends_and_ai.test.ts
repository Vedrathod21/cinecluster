import assert from "node:assert/strict";
import test from "node:test";
import { allRegisteredBackends, getBackend } from "../src/backends.ts";
import {
  encodeRgbPng,
  makeTasks,
  measureTemporalCoherence,
  splitRows,
  stitch,
  validateJob,
} from "../src/jobs.ts";
import {
  defaultModelManager,
  ModelManager,
  ModelWeightsMissingError,
  OutOfMemoryGuardError,
} from "../src/models.ts";

test("procedural backend is deterministic and seed-sensitive", async () => {
  const b = getBackend("procedural");
  const r1 = await b.render({ width: 96, height: 54, seed: 7 });
  const r2 = await b.render({ width: 96, height: 54, seed: 7 });
  const r3 = await b.render({ width: 96, height: 54, seed: 8 });
  assert.deepEqual(r1.rgb, r2.rgb);
  assert.notDeepEqual(r1.rgb, r3.rgb);
});

test("procedural tile splits equal single-node full render bit-exactly (1, 3, 7, 64 splits)", async () => {
  const b = getBackend("procedural");
  const W = 128;
  const H = 120;
  const full = await b.render({ width: W, height: H, seed: 11 });
  const fullPng = encodeRgbPng(full.rgb, W, H);

  for (const n of [1, 3, 7, 64]) {
    const p = validateJob("image", {
      width: W,
      height: H,
      tiles: n,
      seed: 11,
      model_id: "procedural",
      partition_mode: "tiled_exact",
    });
    const specs = makeTasks("image", p);
    assert.equal(specs.length, n);
    const bands = [];
    for (const s of specs) {
      const res = await b.render(s.payload);
      const png = encodeRgbPng(res.rgb, s.shape[0], s.shape[1]);
      bands.push({ y0: s.payload.region![0], png });
    }
    const stitched = stitch(bands, W, H, "tiled_exact");
    // Decode pixel data to assert exact pixel equality
    const { decodePng } = await import("../src/jobs.ts");
    const a = decodePng(fullPng);
    const d = decodePng(stitched);
    assert.equal(a.width, d.width);
    assert.equal(a.height, d.height);
    assert.equal(Buffer.compare(a.data, d.data), 0, `mismatch for ${n} splits`);
  }
});

test("splitRows covers entire image without gaps or overlaps", () => {
  for (const h of [17, 100, 540]) {
    for (const n of [1, 3, 8, 16]) {
      const rows = splitRows(h, n);
      assert.equal(rows[0][0], 0);
      assert.equal(rows[rows.length - 1][1], h);
      for (let i = 1; i < rows.length; i++) {
        assert.equal(rows[i][0], rows[i - 1][1]);
      }
    }
  }
});

test("video temporal coherence: adjacent frames differ much less than distant frames", async () => {
  const b = getBackend("procedural");
  const frames: Buffer[] = [];
  for (let i = 0; i < 6; i++) {
    const t = i / 5;
    const res = await b.render({ width: 96, height: 54, seed: 11, t });
    frames.push(encodeRgbPng(res.rgb, 96, 54));
  }
  const coh = measureTemporalCoherence(frames);
  assert.equal(coh.coherent, true);
  assert.ok(coh.adjacentDelta < coh.distantDelta);
});

test("ONNX Runtime backend loads real .onnx weights, validates tensors, and executes inference", async () => {
  assert.ok(allRegisteredBackends().includes("onnx"));
  const statusBefore = defaultModelManager.getStatus("cine-neural-v1");
  assert.equal(statusBefore.installed, true);

  const session = await defaultModelManager.loadOnnxModel("cine-neural-v1");
  assert.deepEqual(session.inputNames, ["input"]);
  assert.deepEqual(session.outputNames, ["output"]);

  const onnxBackend = getBackend("onnx");
  const r = await onnxBackend.render({
    backend: "onnx",
    model_id: "cine-neural-v1",
    prompt: "cosmic nebula",
    width: 64,
    height: 48,
    seed: 11,
  });
  assert.equal(r.rgb.length, 64 * 48 * 3);
  assert.equal(r.executionProvider, "cpu");
  assert.ok(r.inferenceMs >= 0);

  // Prompt sensitivity check
  const r2 = await onnxBackend.render({
    backend: "onnx",
    model_id: "cine-neural-v1",
    prompt: "golden dynasty crown",
    width: 64,
    height: 48,
    seed: 11,
  });
  assert.notDeepEqual(r.rgb, r2.rgb);

  const unloaded = await defaultModelManager.unloadModel("cine-neural-v1");
  assert.equal(unloaded, true);
});

test("uninstalled AI diffusion model strictly fails without procedural fallback", async () => {
  const onnx = getBackend("onnx");
  await assert.rejects(
    () =>
      onnx.render({
        backend: "onnx",
        model_id: "sd-turbo-onnx",
        width: 64,
        height: 64,
      }),
    ModelWeightsMissingError
  );
  assert.throws(
    () =>
      validateJob("image", {
        width: 64,
        height: 64,
        model_id: "sd-turbo-onnx",
      }),
    /not installed/
  );
});

test("OOM memory guard blocks loading when required RAM exceeds free RAM", () => {
  const mm = new ModelManager();
  assert.throws(() => mm.checkMemoryBudget(999_999_999), OutOfMemoryGuardError);
});

test("PyTorch backend probes honestly and does not fabricate inference", async () => {
  const probe = defaultModelManager.probePyTorch(true);
  const pt = getBackend("pytorch");
  if (!probe.available) {
    assert.equal(pt.isAvailable(), false);
    await assert.rejects(() => pt.render({ width: 32, height: 32 }), /unavailable/);
  }
});
