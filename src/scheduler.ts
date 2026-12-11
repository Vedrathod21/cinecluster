import type { NodeRow, TaskRow } from "./db.ts";
import { defaultModelManager } from "./models.ts";
import type { RenderPayload } from "./backends.ts";

export interface CandidateNode {
  row: NodeRow;
  backends: string[];
  ramAvailableMb: number | null;
  ramTotalMb: number | null;
  cores: number;
  tempC: number | null;
  batteryPct: number | null;
  charging: boolean | null;
}

export function parseCandidate(row: NodeRow): CandidateNode {
  const resources = JSON.parse(row.resources_json || "{}") as {
    cpu?: { cores?: number };
    ram_mb?: { total?: number | null; available?: number | null };
  };
  const telemetry = JSON.parse(row.telemetry_json || "{}") as {
    temp_c?: number | null;
    battery_pct?: number | null;
    charging?: boolean | null;
    ram_available_mb?: number | null;
  };
  const backends = JSON.parse(row.backends_json || "[]") as string[];
  return {
    row,
    backends,
    ramAvailableMb: telemetry.ram_available_mb ?? resources.ram_mb?.available ?? resources.ram_mb?.total ?? null,
    ramTotalMb: resources.ram_mb?.total ?? null,
    cores: resources.cpu?.cores ?? 1,
    tempC: telemetry.temp_c ?? null,
    batteryPct: telemetry.battery_pct ?? null,
    charging: telemetry.charging ?? null,
  };
}

export function updateEwmaThroughput(
  prevEwmaMsPerMpix: number | null,
  renderMs: number,
  costPixels: number,
  alpha = 0.35
): number {
  const mpix = Math.max(costPixels / 1_000_000, 0.01);
  const sample = Math.max(0.1, renderMs / mpix);
  if (prevEwmaMsPerMpix === null || !Number.isFinite(prevEwmaMsPerMpix)) {
    return Math.round(sample * 100) / 100;
  }
  return Math.round((alpha * sample + (1 - alpha) * prevEwmaMsPerMpix) * 100) / 100;
}

export function isNodeEligibleForTask(
  node: CandidateNode,
  payload: RenderPayload
): boolean {
  const backend = payload.backend ?? "procedural";
  if (!node.backends.includes(backend)) {
    return false;
  }
  const modelId = payload.model_id ?? backend;
  try {
    const spec = defaultModelManager.getSpec(modelId);
    if (node.ramAvailableMb !== null && node.ramAvailableMb < spec.minRamMb) {
      return false;
    }
  } catch {
    // fallback if unknown custom backend
  }
  return true;
}

export function estimateWorkerSpeedMsPerMpix(node: CandidateNode): number {
  if (node.row.ewma_ms_per_mpix !== null && node.row.ewma_ms_per_mpix > 0) {
    return node.row.ewma_ms_per_mpix;
  }
  if (node.row.bench_ms !== null && node.row.bench_ms > 0) {
    // Benchmark image is 96x54 = 5184 pixels = 0.005184 MPix
    return (node.row.bench_ms / 0.005184) / Math.max(1, Math.sqrt(node.cores));
  }
  return 2500 / Math.max(1, node.cores);
}

export function pickTaskForNode(
  requestingNode: NodeRow,
  queuedTasks: TaskRow[],
  allOnlineNodes: NodeRow[],
  mode: "adaptive" | "lpt" = "adaptive"
): TaskRow | null {
  if (requestingNode.current_task_id) return null;
  const cand = parseCandidate(requestingNode);

  const eligible = queuedTasks.filter((t) => {
    const payload = JSON.parse(t.payload_json) as RenderPayload;
    return isNodeEligibleForTask(cand, payload);
  });
  if (eligible.length === 0) return null;

  if (mode === "lpt") {
    // Phase 1 baseline: pure Largest-Processing-Time (largest pixel cost first)
    return eligible.reduce((best, cur) => (cur.cost > best.cost ? cur : best));
  }

  // Adaptive hardware-aware scheduler:
  // Compute relative speed rank among eligible online nodes
  const myMsPerMpix = estimateWorkerSpeedMsPerMpix(cand);
  const reliabilityPenalty =
    1 + (requestingNode.failed / Math.max(1, requestingNode.completed + requestingNode.failed)) * 2.0;
  const effectiveMyMs = myMsPerMpix * reliabilityPenalty;

  const fasterIdleExists = allOnlineNodes.some((other) => {
    if (other.id === requestingNode.id || other.throttled || !other.online) return false;
    if (other.current_task_id) return false;
    const otherSpeed = estimateWorkerSpeedMsPerMpix(parseCandidate(other));
    return otherSpeed * 1.35 < effectiveMyMs;
  });

  // Sort eligible tasks by cost ascending vs descending
  const sortedDesc = [...eligible].sort((a, b) => b.cost - a.cost || a.idx - b.idx);
  if (fasterIdleExists && sortedDesc.length > 1) {
    // Avoid giving the largest task to a markedly slower node when a faster idle node exists
    return sortedDesc[sortedDesc.length - 1];
  }

  // If this node is >2.5x slower than the fastest active node and only 1 large task remains,
  // check if waiting for the faster node yields faster makespan (avoid straggler tail)
  const fastestOther = allOnlineNodes
    .filter((o) => o.id !== requestingNode.id && o.online && !o.throttled)
    .map((o) => estimateWorkerSpeedMsPerMpix(parseCandidate(o)))
    .sort((a, b) => a - b)[0];

  if (fastestOther && effectiveMyMs > fastestOther * 2.5 && sortedDesc.length === 1) {
    // Only hold back if the fastest node is estimated to finish quickly
    const soleTask = sortedDesc[0];
    const mpix = soleTask.cost / 1_000_000;
    const myPredictedMs = mpix * effectiveMyMs;
    const fastPredictedMs = mpix * fastestOther;
    if (myPredictedMs > fastPredictedMs * 2.5 + 150) {
      return null;
    }
  }

  return sortedDesc[0];
}
