# Security Summary

**Reviewed Files**: 16
**Issues Resolved**: 11

### Issues Resolved
| Area | File | Line | What Was Happening | Impact | Status | How It Was Fixed |
|---|---|---|---|---|---|---|
| Hardcoded Default Secret | `server.ts` | 7 | Server previously fell back to a literal demo secret when `CINECLUSTER_SECRET` was unset. | High | Fixed | Removed literal fallback; added server-side `scrypt` first-run admin setup claim (`POST /api/auth/setup`) and in-memory random worker pairing key. |
| Unauthenticated Read & Output Endpoints | `src/controller.ts` | 538 | Status, job details, outputs, and cancellation endpoints needed authenticated admin sessions. | Medium | Fixed | Added `requireAdmin` Bearer session middleware on all status, job, output, cancel, model, secret-rotation, and audit endpoints. |
| Plaintext-Only Transport | `server.ts` | 57 | Controller previously supported only unencrypted HTTP without TLS or certificate verification. | High | Fixed | Added `src/tls.ts` X.509 generation + HTTPS listener (`--tls` / `CINECLUSTER_TLS_PORT`) and SHA-256 certificate pinning in `src/worker.ts` and `android/termux/cinecluster_worker.py`. |
| Volatility of In-Memory State | `src/controller.ts` | 74 | Jobs, tasks, nodes, and tokens lived only in memory and were lost on restart. | Medium | Fixed | Added `src/db.ts` (`node:sqlite` WAL persistence) with atomic `BEGIN IMMEDIATE` transactions, SHA-256 hashed tokens, and audit logging. |
| Missing Replay & Rate Controls | `src/controller.ts` | 150 | Pairing proofs lacked single-use nonces and endpoints lacked per-IP rate and concurrency caps. | Medium | Fixed | Added `replay_nonces` table (`consumeNonce`), `RateLimiter`, `ConcurrencyLimiter`, request size caps, and security response headers. |
| Default Network Exposure | `server.ts` | 10 | Standalone controller bound `0.0.0.0` unconditionally. | Low | Fixed | Standalone CLI binds `127.0.0.1` by default unless `--expose` or `CINECLUSTER_EXPOSE=1` (or managed `PORT=3000` preview runtime) is set. |
| Non-Constant-Time Node Token Check | `src/controller.ts` | 284 | Hashed worker Bearer tokens were compared with standard `!==` instead of constant-time equality. | Low | Fixed | Switched to `timingSafeEqualStr(sha256Hex(token), row.token_hash)` in `authNode()`. |
| Optional Lease Token Check on Result Submit | `src/controller.ts` | 505 | A worker omitting `lease_token` on `/api/result` bypassed lease-token matching when re-leased the same task. | Medium | Fixed | Enforced `if (task.lease_token && leaseToken !== task.lease_token)` so results without the active lease token are always rejected. |
| Inline Click Handlers & Single-Quote Escaping | `src/dashboard.ts` | 153 | `esc()` did not escape single quotes (`'`), and dynamic IDs were embedded in inline `onclick` attributes. | Medium | Fixed | Added `'` escaping (`&#39;`) and replaced all inline `onclick` attributes with delegated `data-action` click event listeners. |
| Unconfined Model Weights Path | `src/models.ts` | 153 | `loadOnnxModel()` resolved `weightsPath` without confirming it remained inside the workspace directory. | Medium | Fixed | Normalized with `path.resolve(baseDir, spec.weightsPath)` and enforced a strict `baseDir + path.sep` prefix check. |
| Unvalidated TLS SAN Entries | `src/tls.ts` | 26 | Custom `extraSans` entries passed into `ensureTlsMaterial()` were written into `openssl.cnf` without format validation. | Medium | Fixed | Added strict allowlist pattern validation permitting only `DNS:` hostnames and `IP:` addresses. |

### Safeguards Verified
| Area | File | How It's Protected |
|---|---|---|
| Secrets & Credentials | `src/security.ts`, `src/controller.ts` | Admin passcodes are hashed with `scrypt` (or verified via `timingSafeEqual` against `process.env.CINECLUSTER_SECRET`), worker node tokens are hashed with SHA-256 and compared in constant time, and dashboard tokens live only in JS memory. |
| Database Queries | `src/db.ts`, `src/controller.ts` | All SQLite queries use parameterized prepared statements and `BEGIN IMMEDIATE` transaction boundaries; additive schema migrations check `PRAGMA table_info` against a fixed literal column allowlist. |
| Access Control | `src/controller.ts` | Admin routes (including job cancellation and worker key rotation) require a valid session token or env secret; worker routes verify non-revoked, non-expired node tokens and exact active lease ownership + lease token. |
| Safe Rendering | `src/dashboard.ts` | All dynamic values pass through HTML escaping including single quotes, and interactive actions bind via delegated `data-action` attributes with no inline event handlers. |
| File & Config Boundaries | `src/models.ts`, `src/tls.ts` | Model weight loading is confined to the workspace directory, and TLS Subject Alternative Name entries are strictly allowlisted before certificate config generation. |
| Transport Security | `src/tls.ts`, `src/worker.ts` | TLS listener and workers enforce strict certificate validation (`rejectUnauthorized: true`) plus optional SHA-256 certificate pinning. |

## PoC Verification

### Unauthenticated Access to Protected Endpoints
#### Summary
| Field | Value |
|---|---|
| Issue Type | Missing Authentication on Status, Output & Cancel Routes |
| Impact | Medium |
| Affected File | `src/controller.ts:1079` |
| Test Scenario | `GET /api/status`, `GET /api/jobs/job_1`, `POST /api/jobs`, `POST /api/jobs/:id/cancel` without `Authorization` header |

#### How It Was Fixed
Protected routes pass through `requireAdmin`, which verifies the `Bearer` token against active SHA-256 hashed `sessions` rows or `process.env.CINECLUSTER_SECRET` before invoking any route handler.

#### Step-by-Step Trace
| Step | What Happens in the Code | Outcome |
|---|---|---|
| 1 | Unauthenticated request reaches `createControllerRouter` | Enters `requireAdmin` middleware |
| 2 | `getBearer(req)` returns `""`, `verifyAdminBearer("")` returns `false` | Rejected at `src/controller.ts:1081` |
| 3 | Controller records `admin_access` `denied` in `audit_events` and responds `401` | **Handled Safely** |

#### Conclusion
**Fix Verified** - Verified by `tests/03_security_and_tls.test.ts` and `tests/06_stress_and_regression_gates.test.ts`.

### Omitted Lease Token on `/api/result`
#### Summary
| Field | Value |
|---|---|
| Issue Type | Stale Lease Overwrite via Missing `lease_token` |
| Impact | Medium |
| Affected File | `src/controller.ts:498` |
| Test Scenario | Submitting `POST /api/result` for a leased task with `ok: true` and valid PNG checksum, omitting `lease_token` |

#### How It Was Fixed
Changed lease-token verification so any task holding a `lease_token` strictly requires the caller to supply the exact matching token rather than skipping the check when the field is absent.

#### Step-by-Step Trace
| Step | What Happens in the Code | Outcome |
|---|---|---|
| 1 | Result payload without `lease_token` enters `Controller.result()` | `leaseToken` evaluates to `null` |
| 2 | Guard `if (task.lease_token && leaseToken !== task.lease_token)` runs inside `BEGIN IMMEDIATE` transaction | Condition triggers at `src/controller.ts:498` |
| 3 | Controller logs `stale_lease_token` in `audit_events` and returns `{ accepted: false }` | **Handled Safely** |

#### Conclusion
**Fix Verified** - Verified by `tests/06_stress_and_regression_gates.test.ts` (`mandatory lease_token enforcement`).

### Model Path Traversal & TLS Config Injection
#### Summary
| Field | Value |
|---|---|
| Issue Type | Directory Escape & Certificate Config Directive Injection |
| Impact | Medium |
| Affected File | `src/models.ts:153`, `src/tls.ts:25` |
| Test Scenario | Manifest `weightsPath` set to `../../../../etc/passwd`, and `extraSans` containing `DNS:ok.local\nbasicConstraints=CA:TRUE` |

#### How It Was Fixed
`ModelManager.loadOnnxModel()` verifies the normalized path stays strictly inside `process.cwd()` using a trailing separator boundary check. `ensureTlsMaterial()` validates each SAN against a strict DNS/IP regex before writing `openssl.cnf`.

#### Step-by-Step Trace
| Step | What Happens in the Code | Outcome |
|---|---|---|
| 1 | Escaping `weightsPath` reaches `loadOnnxModel()` | `resolved.startsWith(baseDir + path.sep)` returns `false` and throws `ModelValidationError` |
| 2 | Newline-bearing SAN reaches `ensureTlsMaterial()` | `SAN_PATTERN.test(entry)` returns `false` and throws before creating `openssl.cnf` |
| 3 | Neither the host filesystem file nor the certificate generator is touched | **Handled Safely** |

#### Conclusion
**Fix Verified** - Verified by `tests/06_stress_and_regression_gates.test.ts` (`security confinement blocks TLS extraSans injection and escaping model weightsPath`).
