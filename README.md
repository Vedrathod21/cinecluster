# 🚀 CINECLUSTER

*A Cloud Dynasty Venture · Local-First, Smartphone-Powered Distributed Render & AI Inference Infrastructure*

---

## 📌 What is this project?

**CINECLUSTER** is an open-source, local-first, task-level distributed rendering and AI inference runtime. It helps developers, independent creators, and researchers combine everyday laptops, Linux machines, and Android smartphones into a collaborative compute cluster for distributed image rendering, neural inference via ONNX Runtime, and sequential video-frame generation—managed through a secure, real-time web dashboard.

---

## 🎯 Problem Statement

Many users and developers face challenges such as:

- High costs of dedicated desktop GPUs and workstation hardware required for modern AI image and video generation.
- Recurring cloud subscription fees, queue limits, and vendor lock-in on proprietary creative AI platforms.
- Privacy concerns when uploading prompts, frames, and creative assets to external third-party servers.
- Underutilized computing power sitting idle across personal laptops and Android smartphones on the same local network.
- Complexity of building reliable multi-device task distribution with authentication, lease recovery, thermal protection, and restart persistence.

---

## ✨ Features

- **Distributed Image & Video Rendering**: Splits image workloads using `tiled_exact`, `tiled_overlap` (feathered edge blending), or `full_image`, and renders video jobs as distributed frame sequences (`video_sequence`).
- **Real ONNX Runtime & Deterministic Reference Backends**:
  - `cine-neural-v1` (ONNX Runtime CPU inference with prompt and optional `negative_prompt` conditioning).
  - `procedural` (deterministic integer-lattice domain-warped fBM baseline yielding bit-identical output across 1–64 splits).
  - Honest probing for optional `sd-turbo-onnx` and `pytorch-sd-local` weights—strictly refuses silent procedural fallback when AI weights are missing.
- **Staged Video Pipeline**: Computes adjacent vs. distant temporal coherence metrics, supports optional **2× linear midpoint frame interpolation**, and exports animated **GIF** (via `gifenc`) plus **MP4** (when `ffmpeg` is available).
- **Hardware-Aware Adaptive Scheduler**: Uses EWMA per-megapixel throughput tracking, reliability penalties, backend/RAM eligibility filtering, and straggler avoidance alongside the Phase 1 `LPT` baseline scheduler.
- **Fault-Tolerant Task Lifecycle**: Pull-based leases with mandatory `lease_token` checks, heartbeats, automatic lease expiration recovery, bounded retries, idempotency keys, and operator **job cancellation** (`POST /api/jobs/:id/cancel`) with active worker `AbortController` support.
- **Verifiable Backend Provenance**: Records and surfaces each job's actual `execution_provider` (`cpu` for ONNX, `cpu-js` for Node procedural, `cpu-py` for Termux Python worker).
- **Opt-In LAN UDP Device Discovery**: Lightweight secret-free `CINECLUSTER/2` UDP responder and client (`--discover` / `CINECLUSTER_DISCOVER=1`, port `48655`) for automatic LAN pairing.
- **Android Worker Support**: Python/Termux worker (`android/termux/cinecluster_worker.py`) featuring `--discover`, `--check` environment diagnostics, matching NumPy procedural tile rendering, battery/thermal telemetry, and TLS pinning—plus a companion Kotlin project in `android/native/`.
- **Security & Persistence by Design**: Built-in `node:sqlite` WAL persistence surviving restarts, `scrypt` first-run admin setup or `CINECLUSTER_SECRET` override, constant-time hashed node token verification, HMAC-SHA256 pairing proofs with single-use replay nonces, optional HTTPS/TLS with SHA-256 certificate pinning, strict SAN validation, workspace model path confinement, per-IP rate limiting, concurrency caps, and audit logging.
- **Cloud Dynasty Live Dashboard**: Responsive, mobile-friendly control UI with live metrics, worker cards, a copy-ready LAN pairing command panel, AI model preload/unload controls, aspect ratio presets, job cancellation, previews/downloads, worker key rotation, and measured benchmark readouts.

> **Honest Scope Notes**: Large diffusion weights (`sd-turbo-onnx`, `pytorch-sd-local`) must be downloaded separately (`docs/MODEL_INSTALLATION.md`). GPU/NPU execution is only used when supported by the host runtime (CPU provider in the default container). Physical Android phone Wi-Fi acceptance and Kotlin APK builds require physical hardware / Android SDK. Electrical wattage (W / Wh) is not measured without an external power meter (`docs/ENERGY_METHODOLOGY.md`).

---

## 🛠️ Tech Stack

- **Runtime & Server**: Node.js (≥ 22), TypeScript, Express 5, `tsx`
- **Database**: Built-in `node:sqlite` (`DatabaseSync`, WAL mode, atomic `BEGIN IMMEDIATE` transactions)
- **AI Inference**: `onnxruntime-node` (optional PyTorch probe bridge via Python 3)
- **Media & Encoding**: `pngjs`, `gifenc`, FFmpeg (optional, for H.264 MP4 output)
- **Networking & Security**: Node `https` / `dgram` (UDP discovery), OpenSSL self-signed X.509 generation, SHA-256 certificate pinning, HMAC-SHA256, `scrypt`
- **Mobile Workers**: Python 3 + NumPy + Pillow (Termux), Kotlin / Coroutines / ONNX Runtime Android (`android/native/`)
- **Frontend Dashboard**: Embedded responsive HTML5, CSS3 (Cloud Dynasty design tokens), Vanilla ES JavaScript
- **Testing & Reporting**: Built-in `node:test`, `docx`, `pdfkit`

---

## 📥 Installation

### Prerequisites
- **Node.js 22+** and **npm**
- *(Optional)* **FFmpeg** for MP4 video export
- *(Optional)* **Python 3.10+**, `numpy`, and `Pillow` on Android Termux / Linux remote workers

### Setup Steps
```bash
git clone https://github.com/Vedrathod21/cinecluster.git
cd cinecluster
npm install
```

Copy `.env.example` if you want custom configuration:
```bash
cp .env.example .env
```

Available environment variables (`.env.example`):
- `CINECLUSTER_DB` — SQLite database path (default: `data/cinecluster.db`)
- `CINECLUSTER_NAME` — Cluster display name (default: `cinecluster`)
- `CINECLUSTER_SECRET` — Optional server-managed admin passcode
- `CINECLUSTER_WORKER_SECRET` — Optional explicit worker pairing key
- `CINECLUSTER_WORKERS` — Number of embedded loopback workers (default: `2`)
- `CINECLUSTER_EXPOSE` — Set to `1` to bind `0.0.0.0` outside managed port 3000
- `CINECLUSTER_TLS_PORT` — HTTPS listener port (e.g., `3443`)
- `CINECLUSTER_DISCOVER` — Set to `1` to enable UDP LAN discovery responder (port `48655`)

---

## 🚀 How to Use

### 1. Start the Controller & Dashboard
```bash
npm run dev
```
Open `http://localhost:3000`:
- If `CINECLUSTER_SECRET` is unset, use the **First-Run Admin Setup** form to claim a server-side `scrypt`-hashed admin passcode (minimum 8 characters).
- If `CINECLUSTER_SECRET` is configured, sign in with that passcode.
- Two simulated loopback workers (`laptop-sim` and `phone-sim`) automatically pair and run sample `procedural` and `cine-neural-v1` jobs.

### 2. Pair an Android (Termux) or Linux Worker on LAN
Start the host controller with LAN exposure, TLS, and UDP discovery enabled:
```bash
CINECLUSTER_WORKER_SECRET="<your-pairing-secret>" npx tsx server.ts --expose --tls --discover
```
Run the worker on your smartphone in Termux (pass secrets via environment variable or `--secret-file`, never as a CLI flag):
```bash
CINECLUSTER_WORKER_SECRET="<your-pairing-secret>" python3 android/termux/cinecluster_worker.py --discover --pin-sha256 <controller-sha256-fingerprint>
```
Run diagnostics without connecting:
```bash
python3 android/termux/cinecluster_worker.py --check
```

### 3. Build, Lint, Test & Benchmark
```bash
npm run build      # TypeScript check
npm run lint       # Static type lint
npm test           # Automated test suite
npm run benchmark  # Local single-host scheduler & backend benchmark
```

---

## 🏗️ Project Architecture

The project follows a modular architecture:

- **Input Layer:**
  - Embedded Cloud Dynasty web dashboard (`src/dashboard.ts`) for authentication, aspect ratios, prompts / negative prompts, model selection, job cancellation, and LAN pairing commands.
  - Authenticated REST/JSON API (`src/controller.ts`), worker registration with HMAC-SHA256 pairing proofs + replay nonces (`src/protocol.ts`), hardware/thermal/battery telemetry probes (`src/resources.ts`), and opt-in UDP LAN discovery frames (`src/discovery.ts`).
- **Processing Layer:**
  - Render backend registry (`src/backends.ts`) executing real `onnxruntime-node` inference (`cine-neural-v1`) and the deterministic integer-lattice fBM `procedural` engine.
  - Model lifecycle manager (`src/models.ts`, `models/manifest.json`) enforcing workspace path confinement, memory budget checks, tensor validation, and lazy load/unload.
  - Embedded Node workers (`src/worker.ts`), Python Termux worker (`android/termux/cinecluster_worker.py`), and companion native Kotlin Android worker (`android/native/`).
- **Logic Layer:**
  - Central controller state machine (`src/controller.ts`) managing atomic task leases, heartbeats, cancellation propagation, bounded retries, duplicate/stale result rejection, and execution-provider provenance.
  - Hardware-aware adaptive EWMA & LPT task scheduler (`src/scheduler.ts`).
  - Security enforcement layer (`src/security.ts`, `src/tls.ts`) providing `scrypt` authentication, Bearer session tracking, TLS certificate generation with SAN allowlisting, rate limiting, and concurrency limits.
  - SQLite WAL persistence engine (`src/db.ts`) with idempotent additive migrations.
- **Output Layer:**
  - Tile stitching (`tiled_exact` and feathered `tiled_overlap`), temporal coherence measurement, optional 2× midpoint frame interpolation, GIF assembly (`gifenc`), and H.264 MP4 encoding (`ffmpeg`) in `src/jobs.ts`.
  - Authenticated output previews & downloads (`image`, `gif`, `mp4`), persisted audit events, real-time telemetry sparklines, and generated Phase 2 engineering reports (`CINECLUSTER_Phase2_Report.docx`, `CINECLUSTER_Phase2_Report.pdf`).

---

## 💡 Why use this project?

- **Zero-Cost Local MVP**: Runs on laptops and Android smartphones you already own with no mandatory cloud GPU subscription.
- **Privacy by Default**: Prompts, jobs, telemetry, and rendered outputs stay on your local SQLite database and LAN.
- **Engineering Honesty**: Clearly distinguishes verified capabilities from missing weights, CPU-only fallbacks, and hardware-blocked tests—never disguising procedural images as AI outputs.
- **Security-Hardened**: Ships with hashed credentials, replay protection, mandatory lease tokens, TLS pinning, and audit trails rather than trusting an open plaintext network.
- **Modular & Educational**: Clean, readable TypeScript and Python modules make it easy to extend backends, schedulers, and mobile clients.

---

## ❓ Frequently Asked Questions (FAQ)

### What is this project?
CINECLUSTER is an open-source, local-first distributed rendering and AI inference runtime that links laptops and Android devices to process tiled images and video frames collaboratively under one secure controller and live dashboard.

### Is this project free?
Yes. CINECLUSTER is open-source under the MIT License and uses free, open-source runtimes. *(Electricity usage, device wear, and optional third-party open-weights hosting/licenses still apply.)*

### How can I install it?
Install Node.js 22+, clone `https://github.com/Vedrathod21/cinecluster.git`, run `npm install`, and start the app with `npm run dev`. Then open `http://localhost:3000`.

### Can developers contribute?
Yes! Contributions of code, bug reports, Android hardware testing, model adapters, and documentation are welcome. See [CONTRIBUTING.md](CONTRIBUTING.md) to get started.

### Is it suitable for beginners?
Yes. You can launch the controller and two embedded demo workers with a single command (`npm run dev`), inspect clear modular files in `src/`, and learn practical distributed systems and ONNX Runtime concepts hands-on.

For more answers, see the full **[FAQ.md](FAQ.md)**.

---

## 🤝 Contributing

Contributions are warmly welcomed! Please read [CONTRIBUTING.md](CONTRIBUTING.md) for setup guidelines, coding conventions, security practices, and Pull Request steps.

---

## 🐛 Issues and Feedback

Found a bug or have an idea for improvement? Please open a GitHub Issue using the [Bug Report template](.github/ISSUE_TEMPLATE/bug_report.md) or check `docs/TROUBLESHOOTING.md` first.

---

## 📄 License

This project is licensed under the **MIT License** — see the [LICENSE](LICENSE) file for full details.

Copyright © 2026 **Cloud Dynasty** · Created by [Rathod Ved Manishkumar](AUTHOR/ABOUT.md).

---

## ⭐ Support

If you find **CINECLUSTER** useful or inspiring:
- Star the repository on GitHub (`https://github.com/Vedrathod21/cinecluster`).
- Share feedback, device test logs, or feature suggestions via GitHub Issues.
- Explore the author profile and links in [AUTHOR/ABOUT.md](AUTHOR/ABOUT.md).

---

## 🏷️ Keywords & GitHub Topics

`cinecluster` · `cloud-dynasty` · `distributed-computing` · `distributed-ai` · `edge-ai` · `mobile-ai` · `onnx-runtime` · `ai-inference` · `ai-cinema` · `ai-video-pipeline` · `distributed-rendering` · `local-first` · `smartphone-cluster` · `android-termux` · `kotlin-android` · `typescript` · `nodejs` · `express` · `sqlite` · `tls-pinning` · `udp-discovery` · `adaptive-scheduler` · `ewma` · `ffmpeg` · `open-source`
