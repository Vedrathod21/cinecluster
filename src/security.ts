import crypto from "node:crypto";
import type { NextFunction, Request, Response } from "express";
import type { CineClusterDB } from "./db.ts";
import {
  hashPasswordScrypt,
  newToken,
  sha256Hex,
  timingSafeEqualStr,
  verifyPasswordScrypt,
} from "./protocol.ts";

export class RateLimiter {
  private readonly hits = new Map<string, number[]>();
  private readonly maxRequests: number;
  private readonly windowMs: number;
  private readonly cleanupTimer: NodeJS.Timeout;
  blockedCount = 0;

  constructor(maxRequests = 180, windowMs = 60_000) {
    this.maxRequests = maxRequests;
    this.windowMs = windowMs;
    this.cleanupTimer = setInterval(() => this.prune(), windowMs);
    this.cleanupTimer.unref();
  }

  allow(ip: string, now = Date.now()): boolean {
    const cutoff = now - this.windowMs;
    const prev = this.hits.get(ip) ?? [];
    const recent = prev.filter((t) => t > cutoff);
    if (recent.length >= this.maxRequests) {
      this.hits.set(ip, recent);
      this.blockedCount += 1;
      return false;
    }
    recent.push(now);
    this.hits.set(ip, recent);
    return true;
  }

  private prune(): void {
    const cutoff = Date.now() - this.windowMs;
    for (const [ip, times] of this.hits.entries()) {
      const recent = times.filter((t) => t > cutoff);
      if (recent.length === 0) {
        this.hits.delete(ip);
      } else {
        this.hits.set(ip, recent);
      }
    }
  }

  middleware() {
    return (req: Request, res: Response, next: NextFunction) => {
      const ip = getClientIp(req);
      if (!this.allow(ip)) {
        res.status(429).json({ error: "rate limit exceeded" });
        return;
      }
      next();
    };
  }

  stop(): void {
    clearInterval(this.cleanupTimer);
  }
}

export class ConcurrencyLimiter {
  active = 0;
  readonly maxConcurrent: number;
  rejectedCount = 0;

  constructor(maxConcurrent = 128) {
    this.maxConcurrent = maxConcurrent;
  }

  middleware() {
    return (_req: Request, res: Response, next: NextFunction) => {
      if (this.active >= this.maxConcurrent) {
        this.rejectedCount += 1;
        res.status(503).json({ error: "server busy: connection limit reached" });
        return;
      }
      this.active += 1;
      let released = false;
      const release = () => {
        if (!released) {
          released = true;
          this.active = Math.max(0, this.active - 1);
        }
      };
      res.on("finish", release);
      res.on("close", release);
      next();
    };
  }
}

export function getClientIp(req: Request): string {
  const fwd = req.header("x-forwarded-for");
  if (fwd) {
    return fwd.split(",")[0].trim();
  }
  return req.ip || req.socket.remoteAddress || "unknown";
}

export function getBearer(req: Request): string {
  const h = req.header("Authorization") ?? "";
  return h.startsWith("Bearer ") ? h.slice(7).trim() : "";
}

export function securityHeadersMiddleware() {
  return (_req: Request, res: Response, next: NextFunction) => {
    res.setHeader("X-Content-Type-Options", "nosniff");
    res.setHeader("Referrer-Policy", "no-referrer");
    res.setHeader(
      "Content-Security-Policy",
      "default-src 'self'; style-src 'self' 'unsafe-inline'; script-src 'self' 'unsafe-inline'; img-src 'self' blob: data:; connect-src 'self';"
    );
    next();
  };
}

export class AuthManager {
  private readonly db: CineClusterDB;
  private readonly envSecret: string | null;
  private workerSecret: string;
  rejectedAuthCount = 0;

  constructor(db: CineClusterDB, explicitSecret?: string) {
    this.db = db;
    const rawEnv = explicitSecret ?? process.env.CINECLUSTER_SECRET ?? "";
    this.envSecret = rawEnv.trim().length > 0 ? rawEnv.trim() : null;

    // Worker pairing secret: uses configured env/explicit secret when set,
    // or a persisted/in-memory random worker pairing key when admin setup is interactive.
    if (this.envSecret) {
      this.workerSecret = this.envSecret;
    } else {
      const envWorker = (process.env.CINECLUSTER_WORKER_SECRET ?? "").trim();
      this.workerSecret = envWorker || crypto.randomBytes(32).toString("hex");
    }
  }

  hasEnvSecret(): boolean {
    return this.envSecret !== null;
  }

  isSetupRequired(): boolean {
    if (this.envSecret) return false;
    return this.db.getConfig("admin_secret_hash") === null;
  }

  getWorkerPairingSecret(): string {
    return this.workerSecret;
  }

  setupFirstAdmin(passcode: string, ip: string): string {
    if (this.envSecret) {
      throw new Error("Admin secret is managed via environment configuration");
    }
    const clean = String(passcode ?? "");
    if (clean.length < 8) {
      throw new Error("Admin passcode must be at least 8 characters");
    }
    const hash = hashPasswordScrypt(clean);
    const claimed = this.db.setConfigIfAbsent("admin_secret_hash", hash);
    if (!claimed) {
      throw new Error("Admin passcode has already been claimed");
    }
    const token = newToken();
    this.db.createSession(sha256Hex(token), "admin", "claimed-admin");
    this.db.recordAudit("admin", ip, "admin_setup", "auth_config", "success");
    return token;
  }

  verifyAdminPasscode(passcode: string): boolean {
    const clean = String(passcode ?? "");
    if (!clean) return false;
    if (this.envSecret) {
      return timingSafeEqualStr(clean, this.envSecret);
    }
    const stored = this.db.getConfig("admin_secret_hash");
    if (!stored) return false;
    return verifyPasswordScrypt(clean, stored);
  }

  loginAdmin(passcode: string, ip: string): string | null {
    if (!this.verifyAdminPasscode(passcode)) {
      this.rejectedAuthCount += 1;
      this.db.recordAudit("anonymous", ip, "admin_login", "session", "denied");
      return null;
    }
    const token = newToken();
    this.db.createSession(sha256Hex(token), "admin", "dashboard-session");
    this.db.recordAudit("admin", ip, "admin_login", "session", "success");
    return token;
  }

  verifyAdminBearer(bearer: string): boolean {
    if (!bearer) return false;
    // Allow direct configured env secret for CLI/automation or valid session token
    if (this.envSecret && timingSafeEqualStr(bearer, this.envSecret)) {
      return true;
    }
    const session = this.db.getValidSession(sha256Hex(bearer));
    return session !== null && session.role === "admin";
  }

  rotateWorkerSecret(newSecret: string | undefined, ip: string): string {
    if (this.envSecret) {
      // Allow rotating runtime worker pairing key independently when needed,
      // or rotate non-env worker secret
      this.workerSecret = newSecret && newSecret.length >= 12 ? newSecret : newToken();
    } else {
      this.workerSecret = newSecret && newSecret.length >= 12 ? newSecret : newToken();
    }
    this.db.recordAudit("admin", ip, "rotate_worker_secret", "cluster", "success");
    return this.workerSecret;
  }

  logoutSession(bearer: string, ip: string): void {
    if (!bearer) return;
    this.db.revokeSession(sha256Hex(bearer));
    this.db.recordAudit("admin", ip, "admin_logout", "session", "success");
  }
}
