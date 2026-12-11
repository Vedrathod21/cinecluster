/// <reference path="./gifenc.d.ts" />
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { execFile } from "node:child_process";
import { promisify } from "node:util";
import { PNG } from "pngjs";
import gifenc from "gifenc";
import { allRegisteredBackends, type RenderPayload } from "./backends.ts";
import { defaultModelManager } from "./models.ts";

const execFileAsync = promisify(execFile);
const { GIFEncoder, quantize, applyPalette } = gifenc;

export const LIMITS = {
  max_side: 2048,
  max_tiles: 64,
  max_frames: 300,
};

export type PartitionMode =
  | "tiled_exact"
  | "tiled_overlap"
  | "full_image"
  | "video_sequence";

export type SchedulerMode = "adaptive" | "lpt";

export interface ValidatedParams {
  width: number;
  height: number;
  seed: number;
  backend: string;
  model_id: string;
  prompt: string;
  negative_prompt?: string;
  partition_mode: PartitionMode;
  scheduler_mode: SchedulerMode;
  overlap_px?: number;
  tiles?: number;
  frames?: number;
  fps?: number;
  interpolate_x2?: boolean;
}

export interface TaskSpec {
  payload: RenderPayload;
  shape: [number, number];
  cost: number;
}

export function validateJob(kind: string, params: Record<string, unknown>): ValidatedParams {
  if (kind !== "image" && kind !== "video") {
    throw new Error("kind must be 'image' or 'video'");
  }
  const width = Math.trunc(Number(params.width ?? 640));
  const height = Math.trunc(Number(params.height ?? 360));
  if (
    !Number.isFinite(width) ||
    !Number.isFinite(height) ||
    width < 16 ||
    width > LIMITS.max_side ||
    height < 16 ||
    height > LIMITS.max_side
  ) {
    throw new Error(`width/height must be 16..${LIMITS.max_side}`);
  }
  const seed = Math.trunc(Number(params.seed ?? 1));
  if (!Number.isFinite(seed)) {
    throw new Error("invalid seed");
  }

  const model_id = String(params.model_id ?? params.backend ?? "procedural");
  const modelSpec = defaultModelManager.getSpec(model_id);
  const backend = String(params.backend ?? modelSpec.backend);
  if (!allRegisteredBackends().includes(backend)) {
    throw new Error(`unknown backend ${backend}`);
  }
  if (backend !== modelSpec.backend) {
    throw new Error(`model '${model_id}' requires backend '${modelSpec.backend}', not '${backend}'`);
  }

  // Strictly refuse uninstalled AI model weights instead of faking output
  const modelStatus = defaultModelManager.getStatus(model_id);
  if (!modelStatus.installed) {
    throw new Error(
      `Model '${model_id}' is not installed (${modelStatus.statusMessage}). Refusing procedural fallback.`
    );
  }

  const prompt = String(params.prompt ?? "").slice(0, 500);
  const negative_prompt = String(params.negative_prompt ?? "").slice(0, 500);
  const schedulerRaw = String(params.scheduler_mode ?? "adaptive");
  if (schedulerRaw !== "adaptive" && schedulerRaw !== "lpt") {
    throw new Error("scheduler_mode must be 'adaptive' or 'lpt'");
  }

  const defaultPartition: PartitionMode =
    kind === "video"
      ? "video_sequence"
      : modelSpec.supportsTiledExact
        ? "tiled_exact"
        : modelSpec.supportsTiledOverlap
          ? "tiled_overlap"
          : "full_image";

  const partition_mode = String(params.partition_mode ?? defaultPartition) as PartitionMode;
  if (
    partition_mode !== "tiled_exact" &&
    partition_mode !== "tiled_overlap" &&
    partition_mode !== "full_image" &&
    partition_mode !== "video_sequence"
  ) {
    throw new Error(`invalid partition_mode '${partition_mode}'`);
  }
  if (kind === "image" && partition_mode === "tiled_exact" && !modelSpec.supportsTiledExact) {
    throw new Error(
      `Model '${model_id}' does not support mathematically exact arbitrary tile splitting; use 'tiled_overlap' or 'full_image'`
    );
  }

  const out: ValidatedParams = {
    width,
    height,
    seed,
    backend,
    model_id,
    prompt,
    ...(negative_prompt ? { negative_prompt } : {}),
    partition_mode,
    scheduler_mode: schedulerRaw,
  };

  if (kind === "image") {
    if (partition_mode === "full_image") {
      out.tiles = 1;
    } else {
      const tiles = Math.trunc(Number(params.tiles ?? 8));
      if (!Number.isFinite(tiles) || tiles < 1 || tiles > Math.min(LIMITS.max_tiles, height)) {
        throw new Error("tiles out of range");
      }
      out.tiles = tiles;
      if (partition_mode === "tiled_overlap") {
        const overlap = Math.trunc(Number(params.overlap_px ?? 16));
        if (!Number.isFinite(overlap) || overlap < 2 || overlap > 64) {
          throw new Error("overlap_px must be 2..64");
        }
        out.overlap_px = overlap;
      }
    }
  } else {
    const frames = Math.trunc(Number(params.frames ?? 24));
    const fps = Math.trunc(Number(params.fps ?? 12));
    if (
      !Number.isFinite(frames) ||
      !Number.isFinite(fps) ||
      frames < 1 ||
      frames > LIMITS.max_frames ||
      fps < 1 ||
      fps > 60
    ) {
      throw new Error("frames/fps out of range");
    }
    out.frames = frames;
    out.fps = fps;
    if (Boolean(params.interpolate_x2)) {
      out.interpolate_x2 = true;
    }
  }
  return out;
}

export function splitRows(height: number, n: number): Array<[number, number]> {
  const base = Math.floor(height / n);
  const extra = height % n;
  const out: Array<[number, number]> = [];
  let y = 0;
  for (let i = 0; i < n; i++) {
    const step = base + (i < extra ? 1 : 0);
    out.push([y, y + step]);
    y += step;
  }
  return out;
}

export function makeTasks(kind: "image" | "video", p: ValidatedParams): TaskSpec[] {
  const w = p.width;
  const h = p.height;
  const tasks: TaskSpec[] = [];
  if (kind === "image") {
    if (p.partition_mode === "full_image") {
      tasks.push({
        payload: {
          backend: p.backend,
          model_id: p.model_id,
          prompt: p.prompt,
          ...(p.negative_prompt ? { negative_prompt: p.negative_prompt } : {}),
          width: w,
          height: h,
          seed: p.seed,
          t: 0.0,
          region: [0, h],
          core_region: [0, h],
        },
        shape: [w, h],
        cost: w * h,
      });
    } else if (p.partition_mode === "tiled_overlap") {
      const overlap = p.overlap_px ?? 16;
      for (const [cy0, cy1] of splitRows(h, p.tiles ?? 8)) {
        const ry0 = Math.max(0, cy0 - overlap);
        const ry1 = Math.min(h, cy1 + overlap);
        tasks.push({
          payload: {
            backend: p.backend,
            model_id: p.model_id,
            prompt: p.prompt,
            ...(p.negative_prompt ? { negative_prompt: p.negative_prompt } : {}),
            width: w,
            height: h,
            seed: p.seed,
            t: 0.0,
            region: [ry0, ry1],
            core_region: [cy0, cy1],
          },
          shape: [w, ry1 - ry0],
          cost: w * (ry1 - ry0),
        });
      }
    } else {
      for (const [y0, y1] of splitRows(h, p.tiles ?? 8)) {
        tasks.push({
          payload: {
            backend: p.backend,
            model_id: p.model_id,
            prompt: p.prompt,
            ...(p.negative_prompt ? { negative_prompt: p.negative_prompt } : {}),
            width: w,
            height: h,
            seed: p.seed,
            t: 0.0,
            region: [y0, y1],
            core_region: [y0, y1],
          },
          shape: [w, y1 - y0],
          cost: w * (y1 - y0),
        });
      }
    }
  } else {
    const n = p.frames ?? 24;
    for (let i = 0; i < n; i++) {
      const t = i / Math.max(n - 1, 1);
      tasks.push({
        payload: {
          backend: p.backend,
          model_id: p.model_id,
          prompt: p.prompt,
          ...(p.negative_prompt ? { negative_prompt: p.negative_prompt } : {}),
          width: w,
          height: h,
          seed: p.seed,
          t,
          region: [0, h],
          core_region: [0, h],
          frame: i,
        },
        shape: [w, h],
        cost: w * h,
      });
    }
  }
  return tasks;
}

export function encodeRgbPng(rgb: Uint8Array, width: number, height: number): Buffer {
  const png = new PNG({ width, height, colorType: 2, inputColorType: 2, inputHasAlpha: false });
  const rgba = png.data;
  const pixels = width * height;
  for (let i = 0; i < pixels; i++) {
    const s = i * 3;
    const d = i * 4;
    rgba[d] = rgb[s];
    rgba[d + 1] = rgb[s + 1];
    rgba[d + 2] = rgb[s + 2];
    rgba[d + 3] = 255;
  }
  return PNG.sync.write(png, { deflateLevel: 1 });
}

export function decodePng(buf: Buffer): { width: number; height: number; data: Buffer } {
  const parsed = PNG.sync.read(buf);
  return { width: parsed.width, height: parsed.height, data: parsed.data };
}

export function stitch(
  bands: Array<{ y0: number; coreY0?: number; coreY1?: number; png: Buffer }>,
  width: number,
  height: number,
  mode: PartitionMode = "tiled_exact"
): Buffer {
  const canvas = new PNG({ width, height });
  const sorted = [...bands].sort((a, b) => a.y0 - b.y0);

  if (mode === "tiled_overlap") {
    const accum = new Float64Array(width * height * 3);
    const weights = new Float64Array(width * height);

    for (const band of sorted) {
      const tile = PNG.sync.read(band.png);
      const cy0 = band.coreY0 ?? band.y0;
      const cy1 = band.coreY1 ?? band.y0 + tile.height;
      for (let row = 0; row < tile.height; row++) {
        const y = band.y0 + row;
        if (y < 0 || y >= height) continue;
        // Feather weight: 1.0 inside core region, tapering linearly in overlap margins
        let w = 1.0;
        if (y < cy0) {
          const span = Math.max(1, cy0 - band.y0);
          w = (y - band.y0 + 0.5) / span;
        } else if (y >= cy1) {
          const span = Math.max(1, band.y0 + tile.height - cy1);
          w = (band.y0 + tile.height - y - 0.5) / span;
        }
        w = Math.max(0.01, Math.min(1.0, w));
        for (let x = 0; x < width; x++) {
          const src = (row * width + x) * 4;
          const dstPx = y * width + x;
          const dst = dstPx * 3;
          accum[dst] += tile.data[src] * w;
          accum[dst + 1] += tile.data[src + 1] * w;
          accum[dst + 2] += tile.data[src + 2] * w;
          weights[dstPx] += w;
        }
      }
    }
    for (let px = 0; px < width * height; px++) {
      const w = weights[px] || 1.0;
      const d4 = px * 4;
      const d3 = px * 3;
      canvas.data[d4] = Math.round(accum[d3] / w);
      canvas.data[d4 + 1] = Math.round(accum[d3 + 1] / w);
      canvas.data[d4 + 2] = Math.round(accum[d3 + 2] / w);
      canvas.data[d4 + 3] = 255;
    }
    return PNG.sync.write(canvas);
  }

  for (const band of sorted) {
    const tile = PNG.sync.read(band.png);
    const rowBytes = tile.width * 4;
    for (let row = 0; row < tile.height; row++) {
      const srcStart = row * rowBytes;
      const dstStart = (band.y0 + row) * width * 4;
      tile.data.copy(canvas.data, dstStart, srcStart, srcStart + rowBytes);
    }
  }
  return PNG.sync.write(canvas);
}

export function measureTemporalCoherence(framesPng: Buffer[]): {
  adjacentDelta: number;
  distantDelta: number;
  coherent: boolean;
} {
  if (framesPng.length < 2) {
    return { adjacentDelta: 0, distantDelta: 0, coherent: true };
  }
  const decoded = framesPng.map((b) => PNG.sync.read(b).data);
  const frameDiff = (a: Buffer, b: Buffer) => {
    let sum = 0;
    const len = Math.min(a.length, b.length);
    let count = 0;
    for (let i = 0; i < len; i += 4) {
      sum +=
        Math.abs(a[i] - b[i]) +
        Math.abs(a[i + 1] - b[i + 1]) +
        Math.abs(a[i + 2] - b[i + 2]);
      count += 3;
    }
    return count > 0 ? sum / (count * 255) : 0;
  };

  let adjSum = 0;
  for (let i = 1; i < decoded.length; i++) {
    adjSum += frameDiff(decoded[i - 1], decoded[i]);
  }
  const adjacentDelta = Number((adjSum / (decoded.length - 1)).toFixed(5));
  const distantDelta = Number(frameDiff(decoded[0], decoded[decoded.length - 1]).toFixed(5));
  return {
    adjacentDelta,
    distantDelta,
    coherent: decoded.length <= 2 ? adjacentDelta < 0.25 : adjacentDelta <= distantDelta * 0.75 + 0.01,
  };
}

export function interpolateFrames(framesPng: Buffer[]): Buffer[] {
  if (framesPng.length < 2) {
    return [...framesPng];
  }
  const out: Buffer[] = [];
  for (let i = 0; i < framesPng.length - 1; i++) {
    const aBuf = framesPng[i];
    const bBuf = framesPng[i + 1];
    out.push(aBuf);
    const a = PNG.sync.read(aBuf);
    const b = PNG.sync.read(bBuf);
    if (a.width === b.width && a.height === b.height) {
      const mid = new PNG({ width: a.width, height: a.height });
      for (let p = 0; p < a.data.length; p += 4) {
        mid.data[p] = (a.data[p] + b.data[p]) >> 1;
        mid.data[p + 1] = (a.data[p + 1] + b.data[p + 1]) >> 1;
        mid.data[p + 2] = (a.data[p + 2] + b.data[p + 2]) >> 1;
        mid.data[p + 3] = 255;
      }
      out.push(PNG.sync.write(mid, { deflateLevel: 1 }));
    }
  }
  out.push(framesPng[framesPng.length - 1]);
  return out;
}

export function assembleGif(framesPng: Buffer[], fps: number): Buffer {
  const gif = GIFEncoder();
  const delay = Math.max(20, Math.round(1000 / fps));
  for (let i = 0; i < framesPng.length; i++) {
    const decoded = PNG.sync.read(framesPng[i]);
    const palette = quantize(decoded.data, 256);
    const index = applyPalette(decoded.data, palette);
    gif.writeFrame(index, decoded.width, decoded.height, {
      palette,
      delay,
      repeat: i === 0 ? 0 : undefined,
    });
  }
  gif.finish();
  return Buffer.from(gif.bytes());
}

export async function assembleMp4(
  framesPng: Buffer[],
  fps: number
): Promise<Buffer | null> {
  let tmpDir: string | null = null;
  try {
    tmpDir = await fs.promises.mkdtemp(path.join(os.tmpdir(), "cinecluster-"));
    for (let i = 0; i < framesPng.length; i++) {
      const name = `f${String(i).padStart(5, "0")}.png`;
      await fs.promises.writeFile(path.join(tmpDir, name), framesPng[i]);
    }
    const outPath = path.join(tmpDir, "out.mp4");
    await execFileAsync(
      "ffmpeg",
      [
        "-y",
        "-loglevel",
        "error",
        "-framerate",
        String(fps),
        "-i",
        path.join(tmpDir, "f%05d.png"),
        "-c:v",
        "libx264",
        "-pix_fmt",
        "yuv420p",
        outPath,
      ],
      { timeout: 60000 }
    );
    return await fs.promises.readFile(outPath);
  } catch {
    return null;
  } finally {
    if (tmpDir) {
      await fs.promises.rm(tmpDir, { recursive: true, force: true }).catch(() => {});
    }
  }
}
