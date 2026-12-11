import fs from "node:fs";
import os from "node:os";
import path from "node:path";

function readText(filePath: string): string | null {
  try {
    return fs.readFileSync(filePath, "utf8").trim();
  } catch {
    return null;
  }
}

export function detectPlatform(env: NodeJS.ProcessEnv = process.env): string {
  if ("ANDROID_ROOT" in env || (env.PREFIX ?? "").includes("com.termux")) {
    return "android-termux";
  }
  return os.platform();
}

export function cpuInfo(root = "/"): { cores: number; model: string | null } {
  const txt = readText(path.join(root, "proc/cpuinfo")) ?? "";
  let model: string | null = null;
  for (const line of txt.split(/\r?\n/)) {
    const lower = line.toLowerCase();
    if (lower.startsWith("model name") || lower.startsWith("hardware")) {
      const idx = line.indexOf(":");
      if (idx !== -1) {
        model = line.slice(idx + 1).trim();
        break;
      }
    }
  }
  return { cores: os.cpus().length || 1, model };
}

export function ramMb(root = "/"): { total: number | null; available: number | null } {
  const txt = readText(path.join(root, "proc/meminfo"));
  if (!txt) {
    return {
      total: Math.floor(os.totalmem() / (1024 * 1024)),
      available: Math.floor(os.freemem() / (1024 * 1024)),
    };
  }
  const vals: Record<string, number> = {};
  for (const line of txt.split(/\r?\n/)) {
    const parts = line.replace(":", " ").trim().split(/\s+/);
    if (parts.length >= 2 && /^\d+$/.test(parts[1])) {
      vals[parts[0]] = Math.floor(Number(parts[1]) / 1024);
    }
  }
  return {
    total: vals.MemTotal ?? null,
    available: vals.MemAvailable ?? null,
  };
}

export function gpus(root = "/"): string[] {
  const found: string[] = [];
  try {
    const drmDir = path.join(root, "sys/class/drm");
    if (fs.existsSync(drmDir)) {
      for (const entry of fs.readdirSync(drmDir)) {
        if (entry.startsWith("card")) {
          const v = readText(path.join(drmDir, entry, "device/vendor"));
          if (v) found.push(`drm-vendor:${v}`);
        }
      }
    }
  } catch {
    // ignore
  }
  return found;
}

export function temperatureC(root = "/"): number | null {
  const temps: number[] = [];
  try {
    const thermalDir = path.join(root, "sys/class/thermal");
    if (fs.existsSync(thermalDir)) {
      for (const entry of fs.readdirSync(thermalDir)) {
        if (entry.startsWith("thermal_zone")) {
          const v = readText(path.join(thermalDir, entry, "temp"));
          if (v && /^-?\d+$/.test(v)) {
            const t = Number(v);
            temps.push(Math.abs(t) > 200 ? t / 1000.0 : t);
          }
        }
      }
    }
  } catch {
    // ignore
  }
  return temps.length > 0 ? Math.max(...temps) : null;
}

export function battery(root = "/"): { pct: number | null; charging: boolean | null } {
  try {
    const psDir = path.join(root, "sys/class/power_supply");
    if (fs.existsSync(psDir)) {
      for (const entry of fs.readdirSync(psDir)) {
        const cap = readText(path.join(psDir, entry, "capacity"));
        if (cap && /^\d+$/.test(cap)) {
          const status = (readText(path.join(psDir, entry, "status")) ?? "").toLowerCase();
          return { pct: Number(cap), charging: status === "charging" || status === "full" };
        }
      }
    }
  } catch {
    // ignore
  }
  return { pct: null, charging: null };
}

export function describeResources(root = "/") {
  return {
    platform: detectPlatform(),
    cpu: cpuInfo(root),
    ram_mb: ramMb(root),
    gpus: gpus(root),
    npu: "unknown",
  };
}

export interface TelemetrySnapshot {
  temp_c: number | null;
  battery_pct: number | null;
  charging: boolean | null;
  load: number | null;
  ram_available_mb: number | null;
}

export function readTelemetry(root = "/"): TelemetrySnapshot {
  const b = battery(root);
  const cpus = os.cpus().length || 1;
  const loadAvg = os.loadavg()[0];
  const load = Number.isFinite(loadAvg) ? Math.round((loadAvg / cpus) * 1000) / 1000 : null;
  return {
    temp_c: temperatureC(root),
    battery_pct: b.pct,
    charging: b.charging,
    load,
    ram_available_mb: ramMb(root).available,
  };
}
