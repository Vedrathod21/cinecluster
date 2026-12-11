# 🧑‍🔬 Frequently Asked Questions (FAQ) — CINECLUSTER

## General Questions

### What is CINECLUSTER?
CINECLUSTER (a Cloud Dynasty venture) is an open-source, local-first distributed rendering and AI inference runtime. It connects laptops, Linux machines, and Android smartphones (via Termux or the companion native Kotlin app) to a central Express/TypeScript controller to collaboratively process distributed image tiles and sequential video frames over a local network.

### Why was this project created?
High-end AI image and video generation typically demands expensive GPUs, powerful desktops, or recurring cloud subscriptions. CINECLUSTER was created to make collaborative cinematic rendering and distributed AI experimentation more accessible using everyday hardware you already own, while keeping processing and data local-first.

### Who can use this project?
- Independent creators and experimental filmmakers exploring local-first rendering workflows.
- Developers and students learning distributed systems (task leases, heartbeats, EWMA scheduling, fault recovery, SQLite WAL persistence, and TLS pinning).
- Edge AI and open-source contributors experimenting with ONNX Runtime inference on laptops and Android devices.

---

## Installation Questions

### How do I install this project?
1. Clone the repository from GitHub (`https://github.com/Vedrathod21/cinecluster`).
2. Run `npm install` inside the project directory.
3. Start the controller and embedded demo workers with `npm run dev`.
4. Open `http://localhost:3000` in your browser and claim your first-run admin passcode (or set `CINECLUSTER_SECRET` in your environment beforehand).

To pair an Android phone over LAN via Termux, start the host with:
```bash
npx tsx server.ts --expose --tls --discover
```
Then see `android/termux/README_TERMUX.md` to run `android/termux/cinecluster_worker.py` with `CINECLUSTER_WORKER_SECRET` set via environment variable.

### What are the requirements?
- **Controller / Laptop Worker**: Node.js 22 or newer, npm, and Linux/macOS/Windows.
- **Optional MP4 Video Export**: `ffmpeg` installed on `PATH` (GIF export works without FFmpeg via `gifenc`).
- **Optional Android Termux Worker**: Python 3.10+, `numpy`, and `Pillow` (plus optional `termux-api` for battery/thermal telemetry).
- **Optional Native Android App**: Android SDK (compileSdk 34, minSdk 26) and JDK 17 to build `android/native/`.
- **Optional Large Diffusion Models**: At least 4 GB free RAM and disk space for separate open-weights downloads (see `docs/MODEL_INSTALLATION.md`).

---

## Technical Questions

### Which technologies are used?
- **Backend & Controller**: Node.js 22, Express 5, TypeScript (`tsx`)
- **Persistence**: Built-in `node:sqlite` (`DatabaseSync`) in WAL mode with atomic transactions
- **AI & Rendering**: `onnxruntime-node` (`cine-neural-v1` ONNX neural shader), deterministic integer-lattice fBM `procedural` backend, optional `pytorch` probe bridge
- **Media Processing**: `pngjs`, `gifenc`, and optional `ffmpeg` (H.264 MP4)
- **Networking & Security**: Optional HTTPS/TLS with SHA-256 certificate pinning (`src/tls.ts`), HMAC-SHA256 pairing proofs with single-use replay nonces, `scrypt` admin passcodes, Bearer session tokens, per-IP rate limiting, and opt-in UDP LAN discovery (`CINECLUSTER/2` on port `48655`)
- **Mobile Workers**: Python Termux worker (`android/termux/cinecluster_worker.py`) and companion Kotlin Android project (`android/native/`)
- **Dashboard**: Embedded responsive HTML/CSS/JS UI styled with the Cloud Dynasty design tokens

### Can I modify the source code?
Yes. CINECLUSTER is open-source, modular, and designed to be extended—you can add new render backends in `src/backends.ts`, register models in `models/manifest.json`, tune scheduling heuristics in `src/scheduler.ts`, or customize the dashboard in `src/dashboard.ts`.

### Does it support APIs?
Yes. The controller exposes REST/JSON endpoints, including:
- **Public**: `GET /api/health`, `GET /api/auth/status`, `POST /api/auth/setup`, `POST /api/auth/login`, `POST /api/auth/logout`
- **Admin (Bearer token required)**: `GET /api/status`, `GET /api/models`, `POST /api/models/:id/load`, `POST /api/models/:id/unload`, `POST /api/jobs`, `GET /api/jobs/:id`, `GET /api/jobs/:id/:output`, `POST /api/jobs/:id/cancel`, `GET /api/audit`, `POST /api/admin/rotate-secret`, `POST /api/admin/nodes/:id/revoke`
- **Worker Protocol**: `POST /api/register`, `POST /api/heartbeat`, `POST /api/poll`, `POST /api/result`

---

## Contribution Questions

### How can I contribute?
Read [CONTRIBUTING.md](CONTRIBUTING.md) for the step-by-step workflow: fork the repository, create a feature or fix branch, follow existing TypeScript/Python conventions, run `npm run build`, `npm run lint`, and `npm test`, and open a Pull Request.

### How can I report bugs?
Open a new issue using the GitHub Bug Report template at [.github/ISSUE_TEMPLATE/bug_report.md](.github/ISSUE_TEMPLATE/bug_report.md) with clear reproduction steps, environment details, and any error logs or screenshots.

### Support
- Check `docs/TROUBLESHOOTING.md`, `docs/DEPLOYMENT.md`, and `docs/DATABASE_RECOVERY.md` for operational guidance.
- Open a GitHub Issue or Discussion on `https://github.com/Vedrathod21/cinecluster`.
- Learn more about the author or get in touch via [AUTHOR/ABOUT.md](AUTHOR/ABOUT.md).
