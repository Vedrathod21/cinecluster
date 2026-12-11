# CINECLUSTER — Phase 2 · a Cloud Dynasty venture

Local-first, security-hardened, persistent distributed render and AI inference runtime: an Express/TypeScript **controller** with SQLite WAL persistence, optional TLS + certificate pinning, hardware-aware adaptive EWMA scheduling, `onnxruntime-node` AI inference, and multi-worker PNG/GIF/MP4 assembly, styled with the Cloud Dynasty design system.

## Honest Status Matrix

| Capability | Classification | Evidence & Scope |
|---|---|---|
| Core distributed runtime, leases, heartbeats, fault recovery | **VERIFIED** | 31/32 tests pass across 5 consecutive runs (`docs/evidence/test_run_1..5.txt`) |
| SQLite WAL persistence & controller restart recovery | **VERIFIED** | Jobs, tasks, outputs, nodes, sessions, audit events survive restart (`tests/04_persistence_and_reliability.test.ts`) |
| Security: `scrypt` admin setup/login, Bearer sessions, TLS pinning, replay nonces, rate limiting | **VERIFIED** | Automated security & TLS pinning tests (`tests/03_security_and_tls.test.ts`), `walkthrough.md` |
| Deterministic `procedural` backend (1..64 splits bit-exact) | **VERIFIED** | Bit-identical pixel equality across single & distributed renders (`tests/01`, `tests/05`) |
| Real ONNX Runtime (`onnxruntime-node`) inference (`cine-neural-v1`) | **VERIFIED** | Loads `models/cine_neural_shader.onnx`, validates tensors, executes CPU inference, supports `tiled_overlap` feather stitching |
| Large Diffusion weights (`sd-turbo-onnx`, `pytorch-sd-local`) | **NOT INSTALLED / BLOCKED** | Refuses procedural fallback; see `docs/MODEL_INSTALLATION.md` |
| GPU/NPU acceleration (`cuda` / `tensorrt`) | **NOT AVAILABLE IN SANDBOX** | `ort.listSupportedBackends()` confirms `cuda: false, tensorrt: false`; CPU provider only |
| Adaptive EWMA vs LPT scheduler & multi-worker benchmarks | **EXECUTED / MEASURED** | Recorded in `docs/evidence/benchmarks_phase2.json` (single-host sandbox overhead yields speedup < 1.0) |
| Android/Termux worker diagnostics (`--check`) | **TESTED** | `android/termux/cinecluster_worker.py --check` tested in Python 3.11.2 |
| Physical Android phone over Wi-Fi & Native Kotlin app APK build | **BLOCKED** | No physical Android device or Android SDK in sandbox (`android/native/`, `android/termux/README_TERMUX.md`) |
| Electrical power/energy (Watts / Wh) | **NOT MEASURED** | `power_watts: null`; requires external USB/wall meter (`docs/ENERGY_METHODOLOGY.md`) |

## Quickstart (Node.js ≥ 22)

```bash
npm install
npm run build
npm run lint
npm test
npm run benchmark
npm run dev
```

Open `http://localhost:3000`:
- If `CINECLUSTER_SECRET` is unset, use the **First-Run Admin Setup** form to claim a server-side `scrypt`-hashed admin passcode.
- If `CINECLUSTER_SECRET` is set in the environment, sign in with that passcode.

## Layout
`server.ts` · `src/` (`controller.ts`, `worker.ts`, `db.ts`, `security.ts`, `tls.ts`, `models.ts`, `backends.ts`, `jobs.ts`, `scheduler.ts`, `resources.ts`, `dashboard.ts`, `protocol.ts`) · `models/` · `tests/` · `scripts/` · `android/` (`termux/`, `native/`) · `docs/` (`evidence/`, `figures/`, guides) · `walkthrough.md`
