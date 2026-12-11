import fs from "node:fs";
import path from "node:path";
import { DatabaseSync } from "node:sqlite";

export interface NodeRow {
  id: string;
  name: string;
  token_hash: string;
  token_expires_at: number;
  revoked: number;
  platform: string;
  resources_json: string;
  backends_json: string;
  bench_ms: number | null;
  ewma_ms_per_mpix: number | null;
  telemetry_json: string;
  last_seen: number;
  online: number;
  current_task_id: string | null;
  throttled: number;
  completed: number;
  failed: number;
  busy_ms: number;
  registered_at: number;
}

export interface JobRow {
  id: string;
  kind: string;
  params_json: string;
  prompt: string;
  model_id: string;
  partition_mode: string;
  scheduler_mode: string;
  status: string;
  created_at: number;
  finished_at: number | null;
  outputs_json: string;
  error: string | null;
}

export interface TaskRow {
  id: string;
  job_id: string;
  idx: number;
  payload_json: string;
  shape_json: string;
  cost: number;
  status: string;
  node_id: string | null;
  attempts: number;
  lease_expires: number;
  lease_token: string | null;
  idempotency_key: string | null;
  result_png: Uint8Array | null;
  render_ms: number;
  execution_provider: string | null;
  error: string | null;
}

export interface AuditRow {
  id: number;
  ts: number;
  actor: string;
  ip: string;
  action: string;
  target: string;
  outcome: string;
  detail_json: string;
}

export class CineClusterDB {
  readonly db: DatabaseSync;
  readonly dbPath: string;

  constructor(dbPath = "data/cinecluster.db") {
    this.dbPath = dbPath;
    if (dbPath !== ":memory:") {
      const dir = path.dirname(path.resolve(dbPath));
      fs.mkdirSync(dir, { recursive: true, mode: 0o700 });
    }
    this.db = new DatabaseSync(dbPath);
    if (dbPath !== ":memory:") {
      try {
        fs.chmodSync(dbPath, 0o600);
      } catch {
        // ignore if chmod unsupported on virtual fs
      }
      this.db.exec("PRAGMA journal_mode = WAL;");
    }
    this.db.exec("PRAGMA foreign_keys = ON;");
    this.db.exec("PRAGMA busy_timeout = 5000;");
    this.initSchema();
  }

  private initSchema(): void {
    this.db.exec(`
      CREATE TABLE IF NOT EXISTS nodes (
        id TEXT PRIMARY KEY,
        name TEXT UNIQUE NOT NULL,
        token_hash TEXT NOT NULL,
        token_expires_at REAL NOT NULL,
        revoked INTEGER NOT NULL DEFAULT 0,
        platform TEXT NOT NULL DEFAULT 'unknown',
        resources_json TEXT NOT NULL DEFAULT '{}',
        backends_json TEXT NOT NULL DEFAULT '[]',
        bench_ms REAL,
        ewma_ms_per_mpix REAL,
        telemetry_json TEXT NOT NULL DEFAULT '{}',
        last_seen REAL NOT NULL,
        online INTEGER NOT NULL DEFAULT 1,
        current_task_id TEXT,
        throttled INTEGER NOT NULL DEFAULT 0,
        completed INTEGER NOT NULL DEFAULT 0,
        failed INTEGER NOT NULL DEFAULT 0,
        busy_ms REAL NOT NULL DEFAULT 0,
        registered_at REAL NOT NULL
      );

      CREATE TABLE IF NOT EXISTS jobs (
        id TEXT PRIMARY KEY,
        kind TEXT NOT NULL,
        params_json TEXT NOT NULL,
        prompt TEXT NOT NULL DEFAULT '',
        model_id TEXT NOT NULL DEFAULT 'procedural',
        partition_mode TEXT NOT NULL DEFAULT 'tiled_exact',
        scheduler_mode TEXT NOT NULL DEFAULT 'adaptive',
        status TEXT NOT NULL DEFAULT 'running',
        created_at REAL NOT NULL,
        finished_at REAL,
        outputs_json TEXT NOT NULL DEFAULT '[]',
        error TEXT
      );

      CREATE TABLE IF NOT EXISTS job_outputs (
        job_id TEXT NOT NULL,
        name TEXT NOT NULL,
        mime TEXT NOT NULL,
        data BLOB NOT NULL,
        PRIMARY KEY (job_id, name),
        FOREIGN KEY (job_id) REFERENCES jobs(id) ON DELETE CASCADE
      );

      CREATE TABLE IF NOT EXISTS tasks (
        id TEXT PRIMARY KEY,
        job_id TEXT NOT NULL,
        idx INTEGER NOT NULL,
        payload_json TEXT NOT NULL,
        shape_json TEXT NOT NULL,
        cost INTEGER NOT NULL,
        status TEXT NOT NULL DEFAULT 'queued',
        node_id TEXT,
        attempts INTEGER NOT NULL DEFAULT 0,
        lease_expires REAL NOT NULL DEFAULT 0,
        lease_token TEXT,
        idempotency_key TEXT,
        result_png BLOB,
        render_ms REAL NOT NULL DEFAULT 0,
        execution_provider TEXT,
        error TEXT,
        FOREIGN KEY (job_id) REFERENCES jobs(id) ON DELETE CASCADE
      );

      CREATE INDEX IF NOT EXISTS idx_tasks_status ON tasks(status);
      CREATE INDEX IF NOT EXISTS idx_tasks_job ON tasks(job_id);

      CREATE TABLE IF NOT EXISTS task_attempts (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        task_id TEXT NOT NULL,
        job_id TEXT NOT NULL,
        node_id TEXT NOT NULL,
        attempt INTEGER NOT NULL,
        started_at REAL NOT NULL,
        finished_at REAL,
        status TEXT NOT NULL,
        render_ms REAL NOT NULL DEFAULT 0,
        execution_provider TEXT,
        error TEXT
      );

      CREATE TABLE IF NOT EXISTS audit_events (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        ts REAL NOT NULL,
        actor TEXT NOT NULL,
        ip TEXT NOT NULL,
        action TEXT NOT NULL,
        target TEXT NOT NULL,
        outcome TEXT NOT NULL,
        detail_json TEXT NOT NULL DEFAULT '{}'
      );

      CREATE TABLE IF NOT EXISTS sessions (
        token_hash TEXT PRIMARY KEY,
        role TEXT NOT NULL,
        label TEXT NOT NULL,
        created_at REAL NOT NULL,
        expires_at REAL NOT NULL,
        revoked INTEGER NOT NULL DEFAULT 0
      );

      CREATE TABLE IF NOT EXISTS auth_config (
        key TEXT PRIMARY KEY,
        value TEXT NOT NULL
      );

      CREATE TABLE IF NOT EXISTS replay_nonces (
        nonce TEXT PRIMARY KEY,
        expires_at REAL NOT NULL
      );
    `);
    this.ensureColumn("tasks", "execution_provider", "TEXT");
    this.ensureColumn("task_attempts", "execution_provider", "TEXT");
  }

  private ensureColumn(table: "tasks" | "task_attempts", column: string, colType: "TEXT"): void {
    const cols = this.db.prepare(`PRAGMA table_info(${table})`).all() as Array<{ name: string }>;
    if (!cols.some((c) => c.name === column)) {
      this.db.exec(`ALTER TABLE ${table} ADD COLUMN ${column} ${colType};`);
    }
  }

  runInTransaction<T>(fn: () => T): T {
    this.db.exec("BEGIN IMMEDIATE;");
    try {
      const result = fn();
      this.db.exec("COMMIT;");
      return result;
    } catch (err) {
      try {
        this.db.exec("ROLLBACK;");
      } catch {
        // ignore rollback error if already aborted
      }
      throw err;
    }
  }

  getConfig(key: string): string | null {
    const row = this.db
      .prepare("SELECT value FROM auth_config WHERE key = ?")
      .get(key) as { value: string } | undefined;
    return row ? row.value : null;
  }

  setConfig(key: string, value: string): void {
    this.db
      .prepare(
        "INSERT INTO auth_config (key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value"
      )
      .run(key, value);
  }

  setConfigIfAbsent(key: string, value: string): boolean {
    const info = this.db
      .prepare("INSERT OR IGNORE INTO auth_config (key, value) VALUES (?, ?)")
      .run(key, value);
    return Number(info.changes) > 0;
  }

  recordAudit(
    actor: string,
    ip: string,
    action: string,
    target: string,
    outcome: string,
    detail: Record<string, unknown> = {}
  ): void {
    this.db
      .prepare(
        "INSERT INTO audit_events (ts, actor, ip, action, target, outcome, detail_json) VALUES (?, ?, ?, ?, ?, ?, ?)"
      )
      .run(Date.now() / 1000, actor, ip, action, target, outcome, JSON.stringify(detail));
  }

  listAudit(limit = 50): AuditRow[] {
    return this.db
      .prepare("SELECT * FROM audit_events ORDER BY id DESC LIMIT ?")
      .all(limit) as unknown as AuditRow[];
  }

  consumeNonce(nonce: string, ttlSeconds: number): boolean {
    const now = Date.now() / 1000;
    this.db.prepare("DELETE FROM replay_nonces WHERE expires_at < ?").run(now);
    const info = this.db
      .prepare("INSERT OR IGNORE INTO replay_nonces (nonce, expires_at) VALUES (?, ?)")
      .run(nonce, now + ttlSeconds);
    return Number(info.changes) === 1;
  }

  createSession(tokenHash: string, role: string, label: string, ttlSeconds = 43200): void {
    const now = Date.now() / 1000;
    this.db
      .prepare(
        "INSERT INTO sessions (token_hash, role, label, created_at, expires_at, revoked) VALUES (?, ?, ?, ?, ?, 0)"
      )
      .run(tokenHash, role, label, now, now + ttlSeconds);
  }

  getValidSession(tokenHash: string): { role: string; label: string; expires_at: number } | null {
    const now = Date.now() / 1000;
    const row = this.db
      .prepare(
        "SELECT role, label, expires_at FROM sessions WHERE token_hash = ? AND revoked = 0 AND expires_at > ?"
      )
      .get(tokenHash, now) as { role: string; label: string; expires_at: number } | undefined;
    return row ?? null;
  }

  revokeSession(tokenHash: string): void {
    this.db.prepare("UPDATE sessions SET revoked = 1 WHERE token_hash = ?").run(tokenHash);
  }

  revokeAllSessions(): void {
    this.db.prepare("UPDATE sessions SET revoked = 1").run();
  }

  countActiveSessions(): number {
    const now = Date.now() / 1000;
    const row = this.db
      .prepare("SELECT COUNT(*) AS cnt FROM sessions WHERE revoked = 0 AND expires_at > ?")
      .get(now) as { cnt: number };
    return Number(row?.cnt ?? 0);
  }

  close(): void {
    this.db.close();
  }
}
