# Security Summary

**Reviewed Files**: 14
**Issues Resolved**: 6

### Issues Resolved
| Area | File | Line | What Was Happening | Impact | Status | How It Was Fixed |
|---|---|---|---|---|---|---|
| Hardcoded Default Secret | `server.ts` | 7 | Server previously fell back to a literal `"dynasty-demo"` secret when `CINECLUSTER_SECRET` was unset. | High | Fixed | Removed literal fallback; added server-side `scrypt` first-run admin setup claim (`POST /api/auth/setup`) and in-memory random worker pairing key. |
| Unauthenticated Read & Output Endpoints | `src/controller.ts` | 538 | `/api/status`, `/api/jobs/:id`, and `/api/jobs/:id/:output` were readable without authentication. | Medium | Fixed | Added `requireAdmin` Bearer session middleware on all status, job, output, model, and audit endpoints; added `/api/auth/login`, `/api/auth/setup`, and `/api/auth/logout`. |
| Plaintext-Only Transport | `server.ts` | 57 | Controller supported only unencrypted HTTP without TLS or certificate verification. | High | Fixed | Added `src/tls.ts` X.509 generation + HTTPS listener (`--tls` / `CINECLUSTER_TLS_PORT`) and SHA-256 certificate pinning in `src/worker.ts` and `android/termux/cinecluster_worker.py`. |
| Volatility of In-Memory State | `src/controller.ts` | 74 | Jobs, tasks, nodes, and tokens lived only in memory and were lost on restart. | Medium | Fixed | Added `src/db.ts` (`node:sqlite` WAL persistence) with atomic `BEGIN IMMEDIATE` transactions, SHA-256 hashed tokens, and audit logging. |
| Missing Replay & Rate Controls | `src/controller.ts` | 150 | Pairing proofs lacked single-use nonces and endpoints lacked per-IP rate and concurrency caps. | Medium | Fixed | Added `replay_nonces` table (`consumeNonce`), `RateLimiter`, `ConcurrencyLimiter`, request size caps, and security response headers. |
| Default Network Exposure | `server.ts` | 10 | Standalone controller bound `0.0.0.0` unconditionally. | Low | Fixed | Standalone CLI binds `127.0.0.1` by default unless `--expose` or `CINECLUSTER_EXPOSE=1` (or managed `PORT=3000` container runtime) is set. |

### Safeguards Verified
| Area | File | How It's Protected |
|---|---|---|
| Secrets & Credentials | `src/security.ts` | Passcodes are verified on the server via `scrypt` or `timingSafeEqual`; dashboard HTML/JS never embeds secrets and stores session tokens only in JS memory. |
| Database Queries | `src/db.ts`, `src/controller.ts` | All SQLite queries use parameterized prepared statements and `BEGIN IMMEDIATE` transaction boundaries. |
| Access Control | `src/controller.ts` | Admin routes require a valid hashed session token or env secret; worker routes verify non-revoked, non-expired node tokens and lease ownership. |
| Transport Security | `src/tls.ts`, `src/worker.ts` | TLS listener and workers enforce strict certificate validation (`rejectUnauthorized: true`) plus optional SHA-256 certificate pinning. |

## PoC Verification

### Unauthenticated Access to Protected Endpoints
#### Summary
| Field | Value |
|---|---|
| Issue Type | Missing Authentication on Status & Output Routes |
| Impact | Medium |
| Affected File | `src/controller.ts:538` |
| Test Scenario | `GET /api/status`, `GET /api/jobs/job_1`, `POST /api/jobs` without `Authorization` header |

#### How It Was Fixed
Protected routes are routed through `requireAdmin`, which validates the `Bearer` token against active SHA-256 hashed `sessions` rows or `process.env.CINECLUSTER_SECRET` before executing any handler.

#### Step-by-Step Trace
| Step | What Happens in the Code | Outcome |
|---|---|---|
| 1 | Unauthenticated `GET /api/status` reaches `createControllerRouter` | Enters `requireAdmin` middleware |
| 2 | `getBearer(req)` returns `""`, `verifyAdminBearer("")` returns `false` | Rejected at `src/controller.ts:529` |
| 3 | Controller records `admin_access` `denied` in `audit_events` and returns `401` | **Handled Safely** |

#### Conclusion
**Fix Verified** - Verified by `tests/03_security_and_tls.test.ts` (all unauthenticated read/write/output endpoints return `401`).

### Replayed Registration Proof & Stale Worker Task Result
#### Summary
| Field | Value |
|---|---|
| Issue Type | Replay Attack & Stale Lease Overwrite |
| Impact | High |
| Affected File | `src/controller.ts:154` |
| Test Scenario | Re-submitting a captured `/api/register` payload with the same nonce, and submitting `/api/result` from a worker whose lease expired |

#### How It Was Fixed
`/api/register` records each single-use nonce in `replay_nonces` via `INSERT OR IGNORE`, rejecting duplicates. `/api/result` checks `task.status === 'leased'`, `task.node_id === node.id`, `lease_token`, and `idempotency_key` inside an atomic SQLite transaction.

#### Step-by-Step Trace
| Step | What Happens in the Code | Outcome |
|---|---|---|
| 1 | Second `POST /api/register` with captured `{ ts, nonce, proof }` enters `register()` | Reaches `consumeNonce(nonce)` at `src/controller.ts:169` |
| 2 | `INSERT OR IGNORE` returns `changes === 0` -> throws `AuthError` (`401`) | **Replay Blocked** |
| 3 | Stale `POST /api/result` arrives after lease reassignment -> `task.node_id !== node.id` | Rejected `{ accepted: false }` at `src/controller.ts:340` |

#### Conclusion
**Fix Verified** - Verified by `tests/03_security_and_tls.test.ts` and `tests/04_persistence_and_reliability.test.ts`.
