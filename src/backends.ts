import crypto from "node:crypto";
import * as ort from "onnxruntime-node";
import {
  defaultModelManager,
  type ModelManager,
  ModelWeightsMissingError,
} from "./models.ts";

export interface RenderPayload {
  backend?: string;
  model_id?: string;
  prompt?: string;
  negative_prompt?: string;
  width: number;
  height: number;
  region?: [number, number];
  core_region?: [number, number];
  seed?: number;
  t?: number;
  frame?: number;
}

export interface RenderResult {
  rgb: Uint8Array;
  inferenceMs: number;
  executionProvider: string;
  modelId: string;
}

export interface RenderBackend {
  name: string;
  isAvailable(): boolean;
  render(payload: RenderPayload, signal?: AbortSignal): Promise<RenderResult>;
}

const PALETTE: Array<[number, [number, number, number]]> = [
  [0.0, [0x03, 0x05, 0x09]], // Infinite Black
  [0.3, [0x08, 0x0f, 0x1d]], // Midnight Navy
  [0.55, [0x31, 0x5d, 0x91]], // Cosmic Blue
  [0.75, [0x65, 0x50, 0xa0]], // Nebula Violet
  [0.9, [0xaa, 0xb7, 0xc8]], // Royal Platinum
  [1.0, [0xc8, 0xa9, 0x6b]], // Dynasty Gold
];

function latticeHash(ix: number, iy: number, seed: number): number {
  const x = ix | 0;
  const y = iy | 0;
  const s = seed | 0;
  let h = (Math.imul(x, 0x9e3779b1) + Math.imul(y, 0x85ebca77) + Math.imul(s, 0xc2b2ae3d)) >>> 0;
  h ^= h >>> 15;
  h = Math.imul(h, 0x2c1b3c6d) >>> 0;
  h ^= h >>> 12;
  h = Math.imul(h, 0x297a2d39) >>> 0;
  h ^= h >>> 15;
  return (h & 0xffffff) / 16777216.0;
}

function vnoise(px: number, py: number, seed: number): number {
  const ix = Math.floor(px);
  const iy = Math.floor(py);
  const fx = px - ix;
  const fy = py - iy;
  const u = fx * fx * (3.0 - 2.0 * fx);
  const v = fy * fy * (3.0 - 2.0 * fy);
  const a = latticeHash(ix, iy, seed);
  const b = latticeHash(ix + 1, iy, seed);
  const c = latticeHash(ix, iy + 1, seed);
  const d = latticeHash(ix + 1, iy + 1, seed);
  const top = a + (b - a) * u;
  const bot = c + (d - c) * u;
  return top + (bot - top) * v;
}

function fbm(px: number, py: number, seed: number, octaves: number): number {
  let total = 0.0;
  let amp = 0.5;
  let norm = 0.0;
  let x = px;
  let y = py;
  for (let o = 0; o < octaves; o++) {
    total += amp * vnoise(x + 17.31 * o, y + 9.77 * o, seed + 101 * o);
    norm += amp;
    x *= 2.0;
    y *= 2.0;
    amp *= 0.5;
  }
  return total / norm;
}

function colorize(n: number): [number, number, number] {
  if (n <= PALETTE[0][0]) return PALETTE[0][1];
  for (let i = 1; i < PALETTE.length; i++) {
    const [p1, c1] = PALETTE[i];
    if (n <= p1) {
      const [p0, c0] = PALETTE[i - 1];
      const f = (n - p0) / (p1 - p0);
      return [
        c0[0] + (c1[0] - c0[0]) * f,
        c0[1] + (c1[1] - c0[1]) * f,
        c0[2] + (c1[2] - c0[2]) * f,
      ];
    }
  }
  return PALETTE[PALETTE.length - 1][1];
}

export class ProceduralBackend implements RenderBackend {
  name = "procedural";

  isAvailable(): boolean {
    return true;
  }

  async render(p: RenderPayload, signal?: AbortSignal): Promise<RenderResult> {
    const t0 = performance.now();
    const w = Math.trunc(p.width);
    const h = Math.trunc(p.height);
    const [y0, y1] = p.region ?? [0, h];
    const seed = Math.trunc(p.seed ?? 0);
    const t = Number(p.t ?? 0.0);
    const rows = y1 - y0;
    const out = new Uint8Array(rows * w * 3);
    const scale = 4.0 / h;
    const denomW = Math.max(w - 1, 1);
    const denomH = Math.max(h - 1, 1);

    let idx = 0;
    for (let y = y0; y < y1; y++) {
      if (signal?.aborted) {
        throw new Error("Render cancelled");
      }
      const py = y * scale;
      const vy = y / denomH - 0.5;
      const vy2 = vy * vy;
      for (let x = 0; x < w; x++) {
        const px = x * scale;
        const qx = fbm(px + 0.9 * t, py, seed, 3);
        const qy = fbm(px + 5.2, py + 1.3 - 0.6 * t, seed + 7, 3);
        let n = fbm(px + 2.2 * qx, py + 2.2 * qy, seed + 13, 4);
        n = Math.min(1.0, Math.max(0.0, (n - 0.32) * 1.45));
        n = n * n * (3.0 - 2.0 * n);
        const [cr, cg, cb] = colorize(n);

        const star = latticeHash(x, y, seed + 999);
        const starBoost =
          star > 0.9985 ? (((star - 0.9985) / 0.0015) * 200.0) * (1.0 - n) : 0.0;

        const vx = x / denomW - 0.5;
        const vig = 1.0 - 0.9 * (vx * vx + vy2);

        out[idx++] = Math.round(Math.min(255, Math.max(0, (cr + starBoost) * vig)));
        out[idx++] = Math.round(Math.min(255, Math.max(0, (cg + starBoost) * vig)));
        out[idx++] = Math.round(Math.min(255, Math.max(0, (cb + starBoost) * vig)));
      }
    }

    return {
      rgb: out,
      inferenceMs: Math.round((performance.now() - t0) * 100) / 100,
      executionProvider: "cpu-js",
      modelId: "procedural",
    };
  }
}

function promptConditioningScalar(prompt: string, seed: number, negativePrompt = ""): number {
  const neg = negativePrompt.trim().toLowerCase();
  const key = neg ? `${seed}:${prompt.trim().toLowerCase()}!neg:${neg}` : `${seed}:${prompt.trim().toLowerCase()}`;
  const hash = crypto.createHash("sha256").update(key).digest();
  return (hash.readUInt32LE(0) / 0xffffffff) * 2.0 - 1.0;
}

export class OnnxRuntimeBackend implements RenderBackend {
  name = "onnx";
  private readonly modelManager: ModelManager;

  constructor(modelManager: ModelManager = defaultModelManager) {
    this.modelManager = modelManager;
  }

  isAvailable(): boolean {
    return this.modelManager
      .getOnnxProviders()
      .some((p) => p.name === "cpu" && p.bundled);
  }

  async render(p: RenderPayload, signal?: AbortSignal): Promise<RenderResult> {
    const modelId = p.model_id && p.model_id !== "procedural" ? p.model_id : "cine-neural-v1";
    const spec = this.modelManager.getSpec(modelId);
    if (spec.backend !== "onnx") {
      throw new Error(`Model '${modelId}' belongs to backend '${spec.backend}', not 'onnx'`);
    }

    // Strict check: loads real .onnx weights or throws ModelWeightsMissingError
    const session = await this.modelManager.loadOnnxModel(modelId);
    const status = this.modelManager.getStatus(modelId);

    if (modelId === "sd-turbo-onnx") {
      throw new ModelWeightsMissingError(modelId, spec.weightsPath ?? "");
    }

    const t0 = performance.now();
    const w = Math.trunc(p.width);
    const h = Math.trunc(p.height);
    const [y0, y1] = p.region ?? [0, h];
    const seed = Math.trunc(p.seed ?? 1);
    const t = Number(p.t ?? 0.0);
    const promptBias = promptConditioningScalar(p.prompt ?? "", seed, p.negative_prompt ?? "");
    const seedPhase = ((seed % 360) * Math.PI) / 180.0;

    const rows = y1 - y0;
    const totalPixels = rows * w;
    const batchSize = Math.min(totalPixels, 16384);
    const rgb = new Uint8Array(totalPixels * 3);

    const denomW = Math.max(w - 1, 1);
    const denomH = Math.max(h - 1, 1);

    let offset = 0;
    const inputBuf = new Float32Array(batchSize * 6);

    while (offset < totalPixels) {
      if (signal?.aborted) {
        throw new Error("ONNX inference cancelled");
      }
      const count = Math.min(batchSize, totalPixels - offset);
      for (let i = 0; i < count; i++) {
        const pxIdx = offset + i;
        const y = y0 + Math.floor(pxIdx / w);
        const x = pxIdx % w;
        const xn = (x / denomW) * 2.0 - 1.0;
        const yn = (y / denomH) * 2.0 - 1.0;
        const base = i * 6;
        inputBuf[base] = xn;
        inputBuf[base + 1] = yn;
        inputBuf[base + 2] = Math.sin(xn * Math.PI + seedPhase + t * 2.0);
        inputBuf[base + 3] = Math.cos(yn * Math.PI - seedPhase + t * 1.5);
        inputBuf[base + 4] = promptBias;
        inputBuf[base + 5] = t * 2.0 - 1.0;
      }

      const slice = count === batchSize ? inputBuf : inputBuf.subarray(0, count * 6);
      const tensor = new ort.Tensor("float32", slice, [count, 6]);
      const outputs = await session.run({ input: tensor });
      const outData = outputs.output.data as Float32Array;

      for (let i = 0; i < count; i++) {
        const dst = (offset + i) * 3;
        const src = i * 3;
        rgb[dst] = Math.round(Math.min(255, Math.max(0, outData[src] * 255)));
        rgb[dst + 1] = Math.round(Math.min(255, Math.max(0, outData[src + 1] * 255)));
        rgb[dst + 2] = Math.round(Math.min(255, Math.max(0, outData[src + 2] * 255)));
      }
      offset += count;
    }

    return {
      rgb,
      inferenceMs: Math.round((performance.now() - t0) * 100) / 100,
      executionProvider: status.executionProvider ?? "cpu",
      modelId,
    };
  }
}

export class PyTorchBackend implements RenderBackend {
  name = "pytorch";
  private readonly modelManager: ModelManager;

  constructor(modelManager: ModelManager = defaultModelManager) {
    this.modelManager = modelManager;
  }

  isAvailable(): boolean {
    return this.modelManager.probePyTorch().available;
  }

  async render(p: RenderPayload): Promise<RenderResult> {
    const probe = this.modelManager.probePyTorch();
    if (!probe.available) {
      throw new Error(`PyTorch backend unavailable: ${probe.reason}`);
    }
    const modelId = p.model_id ?? "pytorch-sd-local";
    const spec = this.modelManager.getSpec(modelId);
    throw new ModelWeightsMissingError(modelId, spec.weightsPath ?? "models/pytorch-sd-local");
  }
}

const REGISTRY = new Map<string, RenderBackend>([
  ["procedural", new ProceduralBackend()],
  ["onnx", new OnnxRuntimeBackend()],
  ["pytorch", new PyTorchBackend()],
]);

export function registerBackend(backend: RenderBackend): void {
  REGISTRY.set(backend.name, backend);
}

export function getBackend(name: string): RenderBackend {
  const b = REGISTRY.get(name);
  if (!b) {
    throw new Error(`unknown backend '${name}'`);
  }
  return b;
}

export function availableBackends(): string[] {
  return Array.from(REGISTRY.entries())
    .filter(([, backend]) => backend.isAvailable())
    .map(([name]) => name)
    .sort();
}

export function allRegisteredBackends(): string[] {
  return Array.from(REGISTRY.keys()).sort();
}
