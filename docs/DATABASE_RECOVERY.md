# Database Persistence & Recovery Architecture

CINECLUSTER Phase 2 persists runtime state in SQLite (`data/cinecluster.db`) via Node 22's built-in `node:sqlite` (`DatabaseSync`) with `PRAGMA journal_mode = WAL`, `PRAGMA foreign_keys = ON`, and `PRAGMA busy_timeout = 5000`.

## Tables
- **`nodes`**: Registered workers, SHA-256 `token_hash`, `token_expires_at`, `revoked` flag, hardware `resources_json`, `backends_json`, `bench_ms`, `ewma_ms_per_mpix`, latest `telemetry_json`, `current_task_id`.
- **`jobs`**: Job metadata (`kind`, `params_json`, `prompt`, `model_id`, `partition_mode`, `scheduler_mode`, `status`, timestamps, `outputs_json`, `error`).
- **`job_outputs`**: Rendered PNG, GIF, and MP4 binary blobs keyed by `(job_id, name)`.
- **`tasks`**: Task queue & state (`queued`, `leased`, `done`, `failed`), `node_id`, `attempts`, `lease_expires`, `lease_token`, `idempotency_key`, `result_png`, `render_ms`.
- **`task_attempts`**: Historical attempt audit trail per task (`started_at`, `finished_at`, `status`, `render_ms`, `error`).
- **`sessions` & `auth_config`**: SHA-256 hashed Bearer sessions and `scrypt`-hashed admin credential.
- **`audit_events` & `replay_nonces`**: Security event log and single-use pairing nonces.

## Crash & Restart Recovery
1. On controller restart, `Controller.start()` immediately runs `reap()`.
2. Any task left in `leased` state whose `lease_expires` passed during downtime is atomically moved back to `queued` (or `failed` if `attempts >= maxAttempts`) inside `BEGIN IMMEDIATE`.
3. Workers holding stale tokens receive `401` on their next poll/heartbeat and automatically re-register (`POST /api/register`), receiving fresh tokens without duplicating node records.
4. Completed tasks (`status = 'done'`) are immutable and never re-queued.
