import crypto from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { execFileSync } from "node:child_process";
import * as ort from "onnxruntime-node";

export interface ModelSpec {
  id: string;
  name: string;
  backend: "procedural" | "onnx" | "pytorch";
  kind: "image" | "video" | "both";
  license: string;
  description: string;
  weightsPath: string | null;
  minRamMb: number;
  supportsTiledExact: boolean;
  supportsTiledOverlap: boolean;
  supportsFullImage: boolean;
  expectedInputs: string[];
  expectedOutputs: string[];
}

export interface ModelStatus extends ModelSpec {
  installed: boolean;
  loaded: boolean;
  sha256: string | null;
  sizeBytes: number | null;
  estimatedRamMb: number;
  inputNames: string[];
  outputNames: string[];
  executionProvider: string | null;
  statusMessage: string;
}

export interface PyTorchProbeResult {
  available: boolean;
  version: string | null;
  cudaAvailable: boolean;
  mpsAvailable: boolean;
  reason: string;
}

export class ModelWeightsMissingError extends Error {
  constructor(modelId: string, expectedPath: string) {
    super(
      `Model '${modelId}' weights are not installed at '${expectedPath}'. See docs/MODEL_INSTALLATION.md; refusing to fall back to procedural output.`
    );
  }
}

export class ModelValidationError extends Error {}
export class OutOfMemoryGuardError extends Error {}

export class ModelManager {
  private readonly specs = new Map<string, ModelSpec>();
  private readonly onnxSessions = new Map<
    string,
    { session: ort.InferenceSession; sha256: string; sizeBytes: number; provider: string }
  >();
  private pytorchProbeCache: PyTorchProbeResult | null = null;
  readonly manifestPath: string;

  constructor(manifestPath = "models/manifest.json") {
    this.manifestPath = path.resolve(manifestPath);
    this.reloadManifest();
  }

  reloadManifest(): void {
    this.specs.clear();
    if (!fs.existsSync(this.manifestPath)) {
      return;
    }
    const raw = JSON.parse(fs.readFileSync(this.manifestPath, "utf8")) as {
      models?: ModelSpec[];
    };
    for (const m of raw.models ?? []) {
      this.specs.set(m.id, m);
    }
  }

  listSpecs(): ModelSpec[] {
    return Array.from(this.specs.values());
  }

  getSpec(modelId: string): ModelSpec {
    const spec = this.specs.get(modelId);
    if (!spec) {
      throw new Error(`Unknown model '${modelId}'`);
    }
    return spec;
  }

  getOnnxProviders(): Array<{ name: string; bundled: boolean }> {
    return ort.listSupportedBackends();
  }

  probePyTorch(force = false): PyTorchProbeResult {
    if (this.pytorchProbeCache && !force) {
      return this.pytorchProbeCache;
    }
    try {
      const out = execFileSync(
        "python3",
        [
          "-c",
          "import json, torch; print(json.dumps({'version': torch.__version__, 'cuda': bool(torch.cuda.is_available()), 'mps': bool(getattr(torch.backends, 'mps', None) and torch.backends.mps.is_available())}))",
        ],
        { encoding: "utf8", timeout: 4000, stdio: ["ignore", "pipe", "pipe"] }
      ).trim();
      const parsed = JSON.parse(out) as {
        version: string;
        cuda: boolean;
        mps: boolean;
      };
      this.pytorchProbeCache = {
        available: true,
        version: parsed.version,
        cudaAvailable: parsed.cuda,
        mpsAvailable: parsed.mps,
        reason: "ok",
      };
    } catch {
      this.pytorchProbeCache = {
        available: false,
        version: null,
        cudaAvailable: false,
        mpsAvailable: false,
        reason: "torch Python package not installed in container",
      };
    }
    return this.pytorchProbeCache;
  }

  checkMemoryBudget(requiredMb: number): void {
    const freeMb = Math.floor(os.freemem() / (1024 * 1024));
    if (freeMb < requiredMb) {
      throw new OutOfMemoryGuardError(
        `Insufficient free RAM (${freeMb} MB free < ${requiredMb} MB required)`
      );
    }
  }

  async loadOnnxModel(modelId: string): Promise<ort.InferenceSession> {
    const existing = this.onnxSessions.get(modelId);
    if (existing) {
      return existing.session;
    }
    const spec = this.getSpec(modelId);
    if (spec.backend !== "onnx" || !spec.weightsPath) {
      throw new ModelValidationError(`Model '${modelId}' is not an ONNX model`);
    }
    const baseDir = path.resolve(process.cwd());
    const resolved = path.resolve(baseDir, spec.weightsPath);
    if (!resolved.startsWith(baseDir + path.sep)) {
      throw new ModelValidationError(
        `Model '${modelId}' weightsPath escapes allowed workspace directory`
      );
    }
    if (!fs.existsSync(resolved)) {
      throw new ModelWeightsMissingError(modelId, spec.weightsPath);
    }
    this.checkMemoryBudget(spec.minRamMb);

    const bytes = fs.readFileSync(resolved);
    const sha256 = crypto.createHash("sha256").update(bytes).digest("hex");

    // Only select CPU unless CUDA is actually bundled & verified
    const providers = this.getOnnxProviders();
    const cudaAvailable = providers.some((p) => p.name === "cuda" && p.bundled);
    const selectedProvider = cudaAvailable ? "cuda" : "cpu";

    const session = await ort.InferenceSession.create(resolved, {
      executionProviders: [selectedProvider],
    });

    for (const reqIn of spec.expectedInputs) {
      if (!session.inputNames.includes(reqIn)) {
        await session.release();
        throw new ModelValidationError(
          `ONNX model '${modelId}' missing expected input tensor '${reqIn}' (found: ${session.inputNames.join(", ")})`
        );
      }
    }
    for (const reqOut of spec.expectedOutputs) {
      if (!session.outputNames.includes(reqOut)) {
        await session.release();
        throw new ModelValidationError(
          `ONNX model '${modelId}' missing expected output tensor '${reqOut}' (found: ${session.outputNames.join(", ")})`
        );
      }
    }

    this.onnxSessions.set(modelId, {
      session,
      sha256,
      sizeBytes: bytes.length,
      provider: selectedProvider,
    });
    return session;
  }

  async unloadModel(modelId: string): Promise<boolean> {
    const entry = this.onnxSessions.get(modelId);
    if (!entry) return false;
    this.onnxSessions.delete(modelId);
    await entry.session.release();
    return true;
  }

  async disposeAll(): Promise<void> {
    for (const id of Array.from(this.onnxSessions.keys())) {
      await this.unloadModel(id);
    }
  }

  getStatus(modelId: string): ModelStatus {
    const spec = this.getSpec(modelId);
    if (spec.backend === "procedural") {
      return {
        ...spec,
        installed: true,
        loaded: true,
        sha256: null,
        sizeBytes: null,
        estimatedRamMb: spec.minRamMb,
        inputNames: [],
        outputNames: [],
        executionProvider: "cpu-js",
        statusMessage: "ready (deterministic reference)",
      };
    }

    if (spec.backend === "pytorch") {
      const probe = this.probePyTorch();
      const hasWeights = spec.weightsPath ? fs.existsSync(path.resolve(spec.weightsPath)) : false;
      return {
        ...spec,
        installed: probe.available && hasWeights,
        loaded: false,
        sha256: null,
        sizeBytes: null,
        estimatedRamMb: spec.minRamMb,
        inputNames: [],
        outputNames: [],
        executionProvider: probe.cudaAvailable ? "cuda" : probe.available ? "cpu" : null,
        statusMessage: !probe.available
          ? probe.reason
          : hasWeights
            ? "ready"
            : `weights missing at ${spec.weightsPath}`,
      };
    }

    const loaded = this.onnxSessions.get(modelId);
    const resolved = spec.weightsPath ? path.resolve(spec.weightsPath) : null;
    const exists = Boolean(resolved && fs.existsSync(resolved));
    const stat = exists && resolved ? fs.statSync(resolved) : null;
    const estimatedRamMb = stat
      ? Math.max(spec.minRamMb, Math.ceil((stat.size * 4) / (1024 * 1024)))
      : spec.minRamMb;

    return {
      ...spec,
      installed: exists,
      loaded: Boolean(loaded),
      sha256: loaded?.sha256 ?? null,
      sizeBytes: loaded?.sizeBytes ?? stat?.size ?? null,
      estimatedRamMb,
      inputNames: loaded ? [...loaded.session.inputNames] : [...spec.expectedInputs],
      outputNames: loaded ? [...loaded.session.outputNames] : [...spec.expectedOutputs],
      executionProvider: loaded?.provider ?? null,
      statusMessage: loaded
        ? `loaded (${loaded.provider})`
        : exists
          ? "weights verified on disk (lazy load)"
          : `weights not installed (${spec.weightsPath})`,
    };
  }

  listStatuses(): ModelStatus[] {
    return this.listSpecs().map((s) => this.getStatus(s.id));
  }

  healthCheck() {
    const onnxProviders = this.getOnnxProviders();
    const pt = this.probePyTorch();
    let freeStorageMb: number | null = null;
    try {
      const st = fs.statfsSync(path.dirname(this.manifestPath));
      freeStorageMb = Math.floor((Number(st.bavail) * Number(st.bsize)) / (1024 * 1024));
    } catch {
      freeStorageMb = null;
    }
    return {
      free_storage_mb: freeStorageMb,
      free_ram_mb: Math.floor(os.freemem() / (1024 * 1024)),
      backends: {
        procedural: { healthy: true, detail: "deterministic reference active" },
        onnx: {
          healthy: onnxProviders.some((p) => p.name === "cpu" && p.bundled),
          providers: onnxProviders,
          loaded_models: Array.from(this.onnxSessions.keys()),
        },
        pytorch: {
          healthy: pt.available,
          detail: pt.reason,
          cuda: pt.cudaAvailable,
        },
      },
      models: this.listStatuses(),
    };
  }
}

export const defaultModelManager = new ModelManager();
