const fs = require("fs");
const D = require("docx");
const { Document, Packer, Paragraph, TextRun, ImageRun, Table, TableRow, TableCell, WidthType, ShadingType,
  AlignmentType, HeadingLevel, LevelFormat, BorderStyle, PageBreak, Footer, Header, PageNumber, TableOfContents } = D;
const R = "/home/claude/cinecluster_project/";
const sizes = JSON.parse(fs.readFileSync(R + "docs/sizes.json"));
const metrics = JSON.parse(fs.readFileSync(R + "demo/output/metrics.json"));
const T = metrics.timings, M = metrics.status.metrics;

const BLK = "030509", MID = "080F1D", GOLD = "8A6D2F", BLUE = "315D91", GREY = "5B6573", LINE = "C9D1DB", PALE = "EEF2F7";
const W = 9638;
const FONT = "Arial", HF = "Georgia";

const run = (t, o = {}) => new TextRun({ text: t, font: FONT, size: 21, ...o });
const P = (t, o = {}) => new Paragraph({ spacing: { after: 120, line: 276 }, ...o,
  children: Array.isArray(t) ? t : [run(t)] });
const H1S = [];
const H1 = (t, pb) => { H1S.push(t); return new Paragraph({ heading: HeadingLevel.HEADING_1, pageBreakBefore: !!pb, children: [new TextRun({ text: t, font: HF })] }); };
const H2 = t => new Paragraph({ heading: HeadingLevel.HEADING_2, children: [new TextRun({ text: t, font: HF })] });
const B = (t, lvl = 0) => new Paragraph({ numbering: { reference: "bul", level: lvl }, spacing: { after: 60, line: 264 },
  children: Array.isArray(t) ? t : [run(t)] });
const bold = t => run(t, { bold: true });
const code = t => new Paragraph({ spacing: { after: 20, line: 240 }, shading: { type: ShadingType.CLEAR, fill: PALE },
  children: [new TextRun({ text: t || " ", font: "Courier New", size: 17 })] });
const codeBlock = lines => lines.map(code).concat([new Paragraph({ spacing: { after: 100 }, children: [] })]);

const STAT = { "VERIFIED": "1E7B4F", "PARTIAL": "B7791F", "UNVERIFIED": "B7791F", "NOT BUILT": "A33B3B", "NOT MEASURED": "A33B3B",
  "EXPERIMENTAL": BLUE, "OPEN": "A33B3B", "FIXED": "1E7B4F", "ACCEPTED": GREY, "PASS": "1E7B4F", "NOT EXECUTED": "B7791F",
  "HIGH": "A33B3B", "MEDIUM": "B7791F", "LOW": GREY, "INFO": GREY };
const border = { style: BorderStyle.SINGLE, size: 4, color: LINE };
const borders = { top: border, bottom: border, left: border, right: border };

function cell(content, w, o = {}) {
  const txt = String(content);
  const col = STAT[txt.split(" ")[0] + (txt.startsWith("NOT ") ? " " + txt.split(" ")[1] : "")] || STAT[txt];
  const isStat = o.stat && (STAT[txt] || col);
  return new TableCell({ width: { size: w, type: WidthType.DXA }, borders,
    shading: o.head ? { type: ShadingType.CLEAR, fill: MID } : o.fill ? { type: ShadingType.CLEAR, fill: o.fill } : undefined,
    margins: { top: 60, bottom: 60, left: 100, right: 100 },
    children: [new Paragraph({ spacing: { after: 0, line: 252 }, children: [new TextRun({ text: txt, font: FONT,
      size: o.head ? 18 : 18, bold: !!(o.head || isStat), color: o.head ? "F4F3EF" : isStat ? (STAT[txt] || col) : undefined })] })] });
}
function table(widths, head, rows, statCol = -1) {
  const tw = widths.reduce((a, b) => a + b, 0);
  return new Table({ width: { size: tw, type: WidthType.DXA }, columnWidths: widths,
    rows: [new TableRow({ tableHeader: true, children: head.map((h, i) => cell(h, widths[i], { head: true })) })]
      .concat(rows.map((r, ri) => new TableRow({ cantSplit: true, children: r.map((c, i) =>
        cell(c, widths[i], { stat: i === statCol, fill: ri % 2 ? PALE : undefined })) }))) });
}
const gap = () => new Paragraph({ spacing: { after: 140 }, children: [] });

function img(key, maxW, caption) {
  const [w, h, path] = sizes[key];
  const sc = Math.min(maxW / w, 1);
  const out = [new Paragraph({ alignment: AlignmentType.CENTER, spacing: { before: 80, after: 40 }, keepNext: true,
    children: [new ImageRun({ type: "png", data: fs.readFileSync(R + path), transformation: { width: Math.round(w * sc), height: Math.round(h * sc) },
      altText: { title: caption || key, description: caption || key, name: key } })] })];
  if (caption) out.push(new Paragraph({ alignment: AlignmentType.CENTER, spacing: { after: 160 },
    children: [run(caption, { italics: true, size: 17, color: GREY })] }));
  return out;
}

const ch = [];
// ---------- cover ----------
ch.push(...img("cover", 640));
ch.push(new Paragraph({ spacing: { before: 240, after: 60 }, children: [new TextRun({ text: "Phase 1 Engineering Report", font: HF, size: 44, bold: true, color: MID })] }));
ch.push(new Paragraph({ spacing: { after: 200 }, children: [new TextRun({ text: "Two-device distributed render runtime — built, tested, demonstrated", font: HF, size: 26, italics: true, color: GREY })] }));
ch.push(table([2400, 7238], ["Item", "Detail"], [
  ["Project", "CINECLUSTER — Smartphone-Powered AI Cinema Infrastructure (open-source, local-first)"],
  ["Version / date", "0.1.0 (Phase 1 MVP)  ·  12 December 2026"],
  ["Branding", "Cloud Dynasty design architecture (Celestial Sovereignty palette, Dynasty typography, design tokens)"],
  ["Delivered", "Source code (1,165 lines runtime, 453 lines of tests), 35 automated tests, demo + captured outputs, this report (DOCX + PDF)"],
  ["Verified on", "Linux sandbox, Python 3.12, 1 CPU core, loopback network. NOT yet verified on a physical phone."],
  ["Produced by", "CLOUD DYNASTY organization model (functional roles inside one LLM workflow — no separate agents or humans)"],
]));
ch.push(new Paragraph({ children: [new PageBreak()] }));
ch.push(new Paragraph({ spacing: { after: 160 }, children: [new TextRun({ text: "Contents", font: HF, size: 32, bold: true, color: MID })] }));
const TOC_AT = ch.length; ch.push(new Paragraph({ children: [] }));
ch.push(new Paragraph({ children: [new PageBreak()] }));

// ---------- 1 ----------
ch.push(H1("1. Executive Overview"));
ch.push(P([bold("What was requested. "), run("Use the Cloud Dynasty architecture to brand CINECLUSTER, and deliver source code that has actually been built, tested and verified (code + tests + demo as a zip) together with a complete DOCX/PDF report.")]));
ch.push(P([bold("What was achieved. "), run("A working, tested Phase 1 runtime: a controller and any number of worker nodes that discover each other over UDP, pair with an HMAC secret, pull tasks, render, and return checksummed results; a fault-tolerant scheduler; image jobs split into tiles and stitched back; video jobs split into frames and assembled into GIF/MP4; and a Cloud Dynasty–branded, mobile-friendly dashboard.")]));
ch.push(P([bold("Headline verified result. "), run("A 960×540 image rendered as 16 tiles by two separate worker processes is bit-identical to the same image rendered by a single process. The 35-test suite passed in 5 consecutive full runs with zero failures and zero skips.")]));
ch.push(P([bold("What this is not. "), run("It is not yet AI image or video generation, and it has not yet run on a real smartphone. The shipped render backend is a deterministic procedural generator, chosen deliberately so the distribution logic could be proven exactly; real model backends (ONNX Runtime, PyTorch) are a defined extension point and the next milestone. Sections 2 and 11 list every gap.")]));
ch.push(H2("1.1 Status at a glance"));
ch.push(table([3700, 1700, 4238], ["Capability", "Status", "Basis"], [
  ["UDP discovery + HMAC pairing", "VERIFIED", "7 tests incl. wrong secret, stale proof, garbage packets"],
  ["Scheduler: leases, requeue, thermal/battery gate", "VERIFIED", "Fault-injection tests (dead worker, hot node, low battery)"],
  ["Tile-level distributed image == single-node image", "VERIFIED", "Bit-exact comparison; unit + system + demo"],
  ["Frame jobs → GIF + MP4", "VERIFIED", "System tests + demo (24 frames)"],
  ["Dashboard (Cloud Dynasty UI, mobile layout)", "VERIFIED", "Served + screenshotted from live demo; reduced-motion CSS present"],
  ["Linux worker runtime", "VERIFIED", "Sandbox only (1 core, loopback)"],
  ["Android worker (Termux)", "UNVERIFIED", "Same Python code; never run on a phone"],
  ["Native Android app (Kotlin/NDK), Vulkan/OpenCL", "NOT BUILT", "Out of Phase 1 scope"],
  ["AI model backends (ONNX/PyTorch/llama.cpp)", "NOT BUILT", "Extension point only"],
  ["Model-parallel / pipeline-parallel inference", "NOT BUILT", "Task-level distribution only"],
  ["Real speed-up from multiple devices", "NOT MEASURED", "Sandbox has 1 core; see §8.3"],
  ["Energy, GPU/NPU utilisation, cost per video", "NOT MEASURED", "No instrumentation; see §10"],
], 1));
ch.push(gap());

// ---------- 2 ----------
ch.push(H1("2. Scope, Assumptions and Method"));
ch.push(P("The brief names a long-term vision (global compute network, distributed video inference) and a concrete starting point: a working two-device distributed image-generation prototype. This report follows the starting point and the project's own engineering rule — never claim a feature works without implementation and testing."));
ch.push(H2("2.1 Assumptions (explicit)"));
[
  "Phase 1 acceptance is task-level distribution on a trusted local network (the brief's own distinction between task-level execution and model-parallel inference).",
  "Because no model weights and no network access were available in the build sandbox, a deterministic non-AI backend stands in for a diffusion model. It exists to make distribution verifiable bit-for-bit; it is clearly named 'procedural' everywhere.",
  "Dependencies are limited to the Python standard library plus numpy and Pillow, so the worker has a realistic chance of running under Termux on Android. FastAPI/pytest were not available offline and were not required.",
  "Cloud Dynasty brand tokens (colours, radii, motion rules) were taken exactly from the supplied architecture. Brand web fonts are referenced with local fallbacks because the runtime is offline-first.",
  "No external web sources were consulted for this report; technical statements outside the tested code are general engineering knowledge and are flagged as such.",
].forEach(t => ch.push(B(t)));
ch.push(H2("2.2 Evidence vocabulary"));
ch.push(P("Following the Cloud Dynasty quality protocol, each claim is labelled: Designed → Implemented → Executed → Tested → Verified. In this report VERIFIED means implemented and covered by tests that were actually run; UNVERIFIED means implemented but not run in its target environment; NOT BUILT means absent."));

// ---------- 3 ----------
ch.push(H1("3. Professional Organization"));
ch.push(P("The Cloud Dynasty model was applied as a functional decomposition of one LLM workflow. The roles below describe responsibilities that were carried out in sequence and cross-checked; they are not independent agents or people, and no parallel execution is claimed."));
ch.push(table([2500, 3300, 3838], ["Department / role (from brief)", "Responsibility on this mission", "Concrete output"], [
  ["Technical Engineering — Distributed Systems", "Discovery, pairing, scheduler, leases, fault recovery", "controller.py, discovery.py, protocol.py"],
  ["Technical Engineering — AI/ML", "Backend interface, deterministic generator, tile/frame model", "backends.py, jobs.py"],
  ["Technical Engineering — Android/Linux", "Hardware & thermal/battery telemetry, worker runtime", "resources.py, worker.py"],
  ["Concept & Creative Design (UI/UX)", "Dashboard in Cloud Dynasty design language", "dashboard.py, branding/"],
  ["Testing, Safety & Quality", "35 tests, fault injection, 5-run flakiness check, audit", "tests/, docs/evidence/"],
  ["Production & Project Management", "Scope control, roadmap, packaging, documentation", "README, this report, zip"],
  ["Research & Innovation", "Task-level vs model-parallel analysis; extension design", "§4, §13"],
]));
ch.push(H2("3.1 Roles discovered beyond the brief"));
ch.push(table([2800, 6838], ["Added specialist", "Why it was required"], [
  ["Security / cryptographic protocol reviewer", "Pairing, replay window and auth needed review; found plaintext-transport limitation (§11)."],
  ["Concurrency / reliability engineer", "Threaded controller with leases and long-poll; the audit found a real lease bug (§12)."],
  ["Numerical-determinism analyst", "Bit-exact tile stitching required avoiding transcendental functions and using integer hashing."],
  ["Independent audit director", "Separated test authorship from approval; ran the 5-run check and wrote the open-issue register."],
]));
ch.push(gap());

// ---------- 4 ----------
ch.push(H1("4. Research and Technical Findings"));
ch.push(P("Source note: no web research was performed in this session. The points below are engineering analysis and should be verified against current documentation before commitments are made."));
ch.push(H2("4.1 Task-level distribution versus distributed inference"));
ch.push(P("Task-level distribution sends independent jobs (a tile, a frame) to different devices. Each device needs the whole model in memory, but communication is tiny and failures are cheap to retry. Splitting a single model across devices (tensor or pipeline parallelism) lets a model exceed one device's memory but requires moving activations between devices every layer or stage; over Wi-Fi the latency typically dominates. This is why CINECLUSTER starts with task-level distribution and treats genuine multi-device inference as research."));
ch.push(H2("4.2 Key risks named in the brief, and where they bite"));
ch.push(table([2300, 4300, 3038], ["Challenge", "Implication", "Phase 1 handling"], [
  ["Mobile GPU compatibility", "Vendor drivers and Vulkan/OpenCL support vary widely; model ops may be unsupported", "Only detection stubs; CPU path only. Open."],
  ["Thermal limits", "Sustained load throttles phones; some devices shut down", "Telemetry-based gate on both controller and worker (tested with simulated telemetry)"],
  ["Memory constraints", "Diffusion models can exceed phone RAM even when quantized", "RAM reported; capability filtering by backend only. Open."],
  ["Network latency / bandwidth", "Large results over Wi-Fi; discovery may be blocked by AP isolation", "PNG results + sha256; explicit --controller fallback documented"],
  ["Synchronization", "Nodes die, rejoin, report late", "Leases, heartbeats bound to task id, idempotent results, re-pair requeue"],
  ["Distributed model inference", "Activation transfer cost; partitioning complexity", "Not attempted"],
], -1));
ch.push(gap());
ch.push(H2("4.3 Why a pull model"));
ch.push(P("Workers ask the controller for work (long-poll). This works behind phone NATs and firewalls (the phone only makes outgoing connections), gives natural load balancing (faster nodes ask more often), and lets the controller withhold work from throttled nodes. The demo shows this directly (§8.2)."));

// ---------- 5 ----------
ch.push(H1("5. Architecture"));
ch.push(...img("architecture", 600, "Figure 1 — Five-layer architecture with honest status per layer"));
ch.push(H2("5.1 Design decisions"));
[
  [bold("Standard-library HTTP + UDP. "), run("Smallest dependency surface, easiest to port to Termux; trade-off is no TLS and no async scaling (§11).")],
  [bold("Largest-task-first pull scheduling. "), run("Among tasks a node is capable of, the biggest is leased first (LPT heuristic reduces makespan). It is not speed-predictive; a slow node can still hold one large task.")],
  [bold("Leases + heartbeats that name the task. "), run("A lease expires unless the worker confirms it is still running that exact task; expired tasks are requeued up to 3 attempts, then the job fails.")],
  [bold("Integrity at the boundary. "), run("Results carry a sha256 and must decode to the expected size; anything else counts as a failure and is retried.")],
  [bold("Determinism by construction. "), run("The generator uses integer hashing and only +,−,×,÷, floor and piecewise-linear interpolation, so a pixel's value depends only on its coordinates — never on tile boundaries.")],
].forEach(t => ch.push(B(t)));
ch.push(...img("sequence", 600, "Figure 2 — Pairing and task lifecycle"));
ch.push(...img("knowledge_graph", 520, "Figure 3 — Condensed project knowledge graph (profession → component → test → risk)"));

// ---------- 6 ----------
ch.push(H1("6. Implementation"));
ch.push(H2("6.1 Modules"));
ch.push(table([2400, 1100, 6138], ["File", "Lines", "Responsibility"], [
  ["cinecluster/controller.py", "434", "Node registry, scheduler, leases, requeue, job assembly, HTTP API, metrics"],
  ["cinecluster/worker.py", "144", "Discover, pair, long-poll, execute, heartbeat, re-pair, fault hook for tests"],
  ["cinecluster/backends.py", "115", "Backend registry; deterministic procedural generator in Cloud Dynasty palette"],
  ["cinecluster/jobs.py", "97", "Validation, tile/frame splitting, stitching, GIF/MP4 assembly"],
  ["cinecluster/resources.py", "99", "CPU/RAM/GPU-name/thermal/battery probes (return None when unknown)"],
  ["cinecluster/discovery.py", "74", "UDP responder and probe (broadcast or unicast)"],
  ["cinecluster/dashboard.py, cli.py, protocol.py", "≈200", "Branded dashboard, CLI (controller/worker/submit), HMAC helpers"],
]));
ch.push(gap());
ch.push(H2("6.2 HTTP API"));
ch.push(table([2900, 2000, 4738], ["Endpoint", "Auth", "Purpose"], [
  ["POST /api/register", "HMAC proof", "Pair a node; returns node_id and session token"],
  ["POST /api/poll", "Node token", "Long-poll for a task (≤25 s); returns task or reason (empty / throttled)"],
  ["POST /api/heartbeat", "Node token", "Telemetry + task_id; extends lease only for the confirmed task"],
  ["POST /api/result", "Node token", "PNG (base64) + sha256 + render time; validated before acceptance"],
  ["POST /api/jobs", "Admin secret", "Submit image (tiles) or video (frames) job; parameters range-checked"],
  ["GET /api/status, /api/jobs/{id}, /api/jobs/{id}/output", "None (read-only)", "Dashboard data, job progress, final PNG/GIF/MP4"],
  ["GET /", "None", "Cloud Dynasty dashboard"],
]));
ch.push(gap());
ch.push(H2("6.3 Running it"));
ch.push(...codeBlock([
  "pip install -r requirements.txt",
  "./run_tests.sh                 # 35 tests",
  "python3 demo/run_demo.py       # controller + 2 worker PROCESSES -> demo/output/",
  "",
  "# real devices (laptop controller, phone worker) — see README for Termux notes (UNVERIFIED)",
  "python3 -m cinecluster controller --secret S",
  "python3 -m cinecluster worker --name my-phone --secret S --controller http://LAPTOP_IP:8765",
]));

// ---------- 7 ----------
ch.push(H1("7. Cloud Dynasty Brand Application"));
ch.push(P("CINECLUSTER is presented as a venture inside the Cloud Dynasty ecosystem, applying the supplied design constitution: no generic templates, selective accents, accessibility and performance before effects."));
ch.push(table([3000, 6638], ["Cloud Dynasty element", "Application in CINECLUSTER"], [
  ["Celestial Sovereignty palette", "Infinite Black #030509 background; Midnight/Surface cards; Dynasty Gold for primary action and section numerals; Cosmic Blue → Nebula Violet for progress; Platinum borders"],
  ["Typography (Dynasty Voice)", "Cormorant Garamond headings, Manrope body, IBM Plex Mono labels — with offline local fallbacks (Georgia / system-ui / monospace) so the dashboard works with no internet"],
  ["Seven-pillar numbering", "Dashboard sections use oversized-style numerals 01–04 (Impact, Nodes, Commission, Jobs)"],
  ["UI system", "Midnight-glass sticky header, 14 px radius cards, thin platinum borders, metallic-outline gold button, subtle elevation on hover"],
  ["Motion language", "Gradient progress indicator; all transitions disabled under prefers-reduced-motion"],
  ["Emblem / signature", "Original crown-and-cloud emblem (branding/logo.svg); tagline 'Beyond Boundaries, Beyond Time'; footer line 'We were never made to fit the sky.'"],
  ["Generated imagery", "The procedural backend renders in the brand palette, with gold kept as a rare highlight (accent discipline)"],
]));
ch.push(gap());
ch.push(new Paragraph({ alignment: AlignmentType.CENTER, spacing: { before: 120 }, keepNext: true, children: [
  new ImageRun({ type: "png", data: fs.readFileSync(R + sizes.dashboard_desktop[2]), transformation: { width: 300, height: Math.round(300 * sizes.dashboard_desktop[1] / sizes.dashboard_desktop[0]) }, altText: { title: "Desktop dashboard", description: "Desktop dashboard screenshot", name: "dd" } }),
  run("   "),
  new ImageRun({ type: "png", data: fs.readFileSync(R + sizes.dashboard_mobile[2]), transformation: { width: 150, height: Math.round(150 * sizes.dashboard_mobile[1] / sizes.dashboard_mobile[0]) }, altText: { title: "Mobile dashboard", description: "Mobile dashboard screenshot", name: "dm" } }),
] }));
ch.push(new Paragraph({ alignment: AlignmentType.CENTER, spacing: { after: 160 }, children: [run("Figure 4 — Live dashboard captured from the demo run (desktop and 390 px mobile)", { italics: true, size: 17, color: GREY })] }));
ch.push(...img("cinecluster_image_distributed", 420, "Figure 5 — 960×540 frame rendered as 16 tiles by two worker processes (procedural backend, not AI)"));

// ---------- 8 ----------
ch.push(H1("8. Verification"));
ch.push(H2("8.1 Automated test suite — 35 tests, 5 consecutive runs"));
ch.push(P("Each full run: Ran 35 tests, OK, 0 skipped, ≈17.7 s, with Python warnings for unclosed resources promoted to errors. Logs are in docs/evidence/."));
ch.push(table([2500, 700, 6438], ["Area", "Tests", "What is proven"], [
  ["Renderer / splitting", "8", "Deterministic; seed-sensitive; tiles equal full render bit-exactly for 1, 3, 7, 120 splits; adjacent frames differ < 50% of distant frames (temporal coherence metric); splits cover the image exactly"],
  ["Resources / protocol", "7", "Fake sysfs/procfs parsing (RAM, CPU, hottest thermal zone, battery, GPU vendor); missing data yields None, not a guess; Android platform detection; HMAC accept/reject (wrong secret, name, tamper, stale)"],
  ["Discovery & pairing", "7", "Probe finds controller; garbage and wrong-magic packets ignored; worker discovers and pairs; wrong secret rejected; endpoints require auth; bad job parameters rejected; dashboard served"],
  ["Distribution", "4", "Two workers both contribute and the stitched PNG equals a local render; video → 6-frame GIF with real motion; MP4 container valid; metrics counters correct"],
  ["Resilience", "8", "Dead worker's task requeued and job completes; hot node gets no work; controller gate holds even if a worker ignores temperature; low-battery gate; persistent failure fails job after 3 attempts; corrupt/ mismatched/ wrong-size results rejected; duplicate result ignored; worker re-pairs after token loss without duplicating the node"],
  ["Multi-process", "1", "Separate OS processes: controller + 2 workers via CLI over real sockets; submit client downloads result"],
], -1));
ch.push(gap());
ch.push(H2("8.2 Demo run (separate processes, one machine)"));
ch.push(table([4300, 5338], ["Measurement", "Result"], [
  ["Discovery + pairing of 2 workers", "≈0.9 s (UDP probe on loopback)"],
  ["Image 960×540, 16 tiles", `status done; laptop-sim 14 tasks, phone-sim 2 tasks`],
  ["Distributed output vs single-node render", "Bit-identical: TRUE"],
  ["Video 24 frames 480×270 (GIF + MP4 produced)", `status done; laptop-sim ${metrics.video_job.per_node["laptop-sim"]} frames, phone-sim ${metrics.video_job.per_node["phone-sim"]} frames`],
  ["Impact metrics (brief's list)", `connected devices ${M.connected_devices}; successful tasks ${M.successful_tasks}; generated frames ${M.generated_frames}; compute hours (self-reported) ${M.compute_hours_reported}; failed 0; requeues 0`],
]));
ch.push(gap());
ch.push(...img("distribution", 440, "Figure 6 — Measured task split. 'phone-sim' sleeps 350 ms per task to emulate a slower device"));
ch.push(P("Reading: with no tuning, the pull scheduler gave the emulated slow device 7 of the 40 tasks (2 of 16 tiles, 5 of 24 frames) instead of the 20 an even split would give. This demonstrates load balancing, not real phone performance."));
ch.push(H2("8.3 Performance — honest reading"));
ch.push(P([bold("No speed-up was measured, and none should be inferred. "), run(`The sandbox has one CPU core. The 960×540 image took ${T.image_distributed_s.toFixed(2)} s distributed versus ${T.image_single_process_s.toFixed(2)} s in a single process, i.e. distribution added overhead (HTTP, PNG encode/decode, polling). Real gains require separate physical compute and must be measured on the target devices; tile size should be tuned so compute time dominates transfer time.`)]));
ch.push(H2("8.4 Quality gate"));
ch.push(table([3300, 1700, 4638], ["Criterion", "Status", "Note"], [
  ["Accuracy / correctness", "VERIFIED", "Bit-exact equality tests"],
  ["Reliability", "VERIFIED", "5/5 identical green runs; fault injection"],
  ["Security (LAN scope)", "PARTIAL", "HMAC pairing, token auth, input validation; no TLS"],
  ["Maintainability", "VERIFIED", "Small modules, no third-party runtime beyond numpy/Pillow"],
  ["Innovation", "EXPERIMENTAL", "Temporal consistency only by construction, not for AI models"],
  ["Requirement compliance", "PARTIAL", "Phase 1 software complete; real-phone acceptance pending"],
], 1));
ch.push(gap());

// ---------- 9 ----------
ch.push(H1("9. Simulation and Scenario Analysis", true));
ch.push(P("Scenarios below marked PASS were executed as real fault-injection tests against the running controller and workers; they use simulated telemetry (injected temperature/battery values), not real hardware sensors."));
ch.push(table([2300, 2900, 2800, 1638], ["Scenario", "Condition", "Observed behaviour", "Result"], [
  ["Worker dies mid-task", "Worker takes a task then stops; no heartbeat/result", "Lease expires, task requeued, healthy worker finishes all 4 tiles", "PASS"],
  ["Overheating phone", "Telemetry 90 °C vs limit 75 °C", "Node marked throttled, receives 0 tasks, job completes on other node", "PASS"],
  ["Worker ignores temperature", "Worker-side guard disabled, 95 °C", "Controller gate still withholds work", "PASS"],
  ["Low battery, unplugged", "5 % and not charging", "No tasks issued", "PASS"],
  ["Persistent worker error", "Backend raises on every task", "Retried 3×, then job marked failed", "PASS"],
  ["Corrupt result", "Bad hash, non-image, wrong size", "Rejected, recorded as failure, task retried", "PASS"],
  ["Duplicate/late result", "Result for an already-done task", "Ignored, counter not inflated", "PASS"],
  ["Unauthorised client", "Wrong secret / token", "401, no node created", "PASS"],
  ["Controller forgets a token", "Token invalidated mid-run", "Worker re-pairs, same node record, work resumes", "PASS"],
  ["Wi-Fi partition / AP isolation", "Discovery broadcast blocked", "Documented fallback (--controller); not simulated", "NOT EXECUTED"],
  ["Large-scale (100+ nodes)", "Many concurrent long-polls", "Thread-per-connection server; scalability unknown", "NOT EXECUTED"],
  ["Controller crash", "Process restarts", "In-memory state is lost; jobs must be resubmitted", "NOT EXECUTED"],
], 3));
ch.push(gap());

// ---------- 10 ----------
ch.push(H1("10. Resource and Energy Analysis"));
ch.push(P("Energy and power were not measured and no figures are claimed. What exists: per-task render time (self-reported by workers) aggregated into 'compute hours', and best-effort telemetry (temperature, battery %, load) read from /sys on Linux/Android where present."));
ch.push(P("To obtain real numbers on the target phone: log battery % and temperature before/after a fixed 5-minute job; compute tasks per watt-hour using an inline USB power meter on the charger side; capture per-device tasks/minute from /api/status. The brief's 'cost per generated video' needs electricity price and device wear assumptions, which the user must supply; it is not implemented."));

// ---------- 11 ----------
ch.push(H1("11. Independent Audit"));
ch.push(P("Audit performed against the code and test evidence, separately from the implementation pass. Levels: A technical, B professional, C master (against the original vision)."));
ch.push(table([600, 3600, 1100, 4338], ["ID", "Finding", "Severity", "Recommended correction"], [
  ["A1", "Plain HTTP/UDP: task data and session tokens are readable and replayable on the LAN", "HIGH", "Add TLS (self-signed pinned cert) before any untrusted network; keep trusted-LAN use only"],
  ["A2", "Controller state is in memory; restart loses jobs and node tokens", "MEDIUM", "Persist jobs/tasks (SQLite); workers already re-pair automatically"],
  ["A3", "Secret passed on command line is visible in process lists", "MEDIUM", "Read from environment variable or file"],
  ["A4", "Read-only endpoints (status, outputs) are unauthenticated", "MEDIUM", "Add a viewer token if the LAN is shared"],
  ["A5", "No rate limiting; one thread per connection", "MEDIUM", "Add per-IP limits; move to an async server for >50 nodes"],
  ["A6", "CLI controller binds 0.0.0.0 by default", "LOW", "Default to 127.0.0.1 and require an explicit flag"],
  ["A7", "Scheduler is capability + largest-first only, not speed-predictive", "LOW", "Use per-node throughput EWMA (already collectible) for assignment"],
  ["A8", "Bit-exactness is proven on one machine; cross-CPU/NumPy-version equality unverified", "MEDIUM", "Run the equality test across phone and laptop; fall back to tolerance if needed"],
  ["B1", "Backend is non-AI; AI-quality and memory behaviour on phones are unknown", "HIGH", "Implement ONNX Runtime backend; benchmark on real devices"],
  ["B2", "GPU/NPU detection returns names only; no accelerator execution", "MEDIUM", "Out of Phase 1; schedule for Phase 3"],
  ["C1", "Vision claims (smartphone-powered AI cinema) not yet demonstrated end-to-end", "HIGH", "Complete the real-phone acceptance test, then the model backend"],
], 2));
ch.push(gap());
ch.push(P([bold("Master audit verdict: "), run("Phase 1 software is sound for its stated scope and honestly bounded. It is APPROVED as a verified foundation, and NOT approved as proof of the full vision.")]));

// ---------- 12 ----------
ch.push(H1("12. Meta-Intelligence: Improvement Register"));
ch.push(table([2500, 2500, 2600, 2038], ["Weakness found", "Root cause", "Improvement", "Status"], [
  ["Abandoned task kept its lease forever", "Heartbeat extended the lease of whatever task the controller thought the node held", "Heartbeat now carries task_id; lease extends only if it matches. Re-registration requeues the node's task", "FIXED"],
  ["Hot node could look 'idle' right after pairing", "Telemetry was applied only from the first heartbeat", "Telemetry sent and gated at registration", "FIXED"],
  ["Corrupt-result test skipped nondeterministically", "Test raced a real worker", "Rewritten to drive the controller API directly; 0 skips in 5 runs", "FIXED"],
  ["Gold dominated generated frames", "Palette mapping too hot", "Retuned mapping so gold is a rare highlight (brand accent rule)", "FIXED"],
  ["Compute-hours looked authoritative", "Self-reported by workers", "Footnote on dashboard; labelled in report", "FIXED"],
  ["Items A1–A8, B1–B2, C1", "See §11", "Prioritised in §14", "OPEN"],
], 3));
ch.push(gap());
ch.push(P("The two lease/telemetry defects were found by the new tests themselves (one failing run, then diagnosis by tracing task states), which is the intended payoff of the fault-injection approach."));

// ---------- 13 ----------
ch.push(H1("13. Innovation Lab Findings"));
ch.push(table([1100, 3500, 5038], ["Class", "Concept", "Notes"], [
  ["A", "Deterministic tile equality as a distributed-correctness oracle", "Implemented and used in tests; reusable for any backend that is pixel-local"],
  ["A", "Pull scheduling with thermal/battery admission control", "Implemented; real sensor behaviour on phones still to be validated"],
  ["B", "ONNX Runtime image backend with INT8 quantization", "Plausible on modern phones; needs memory/thermal experiments"],
  ["B", "Speed-aware scheduling from measured per-node throughput", "Data already collected (bench_ms, busy time)"],
  ["B", "Frame chunking: contiguous frame ranges per node for coherence + fewer transfers", "Easy extension of jobs.py"],
  ["C", "Temporal consistency for AI video via shared seed/latent anchoring across nodes", "Research hypothesis; not validated"],
  ["D", "Pipeline-parallel diffusion across phones over Wi-Fi", "Speculative; latency likely prohibitive"],
  ["D", "Global opt-in volunteer compute network", "Requires TLS, identity, abuse protection, result verification"],
], 0));
ch.push(gap());

// ---------- 14 ----------
ch.push(H1("14. Roadmap and Next Milestone", true));
ch.push(H2("14.1 Immediate: complete Phase 1 on real hardware"));
[
  "Run the controller on the laptop and the worker on the phone (Termux route in README, UNVERIFIED), same Wi-Fi.",
  "Confirm the phone appears in the dashboard, completes tasks, and that the stitched image equals the laptop-only render (checks A8 across CPU architectures).",
  "Pull the phone's network mid-job; confirm the job still completes via requeue.",
  "Record tasks/minute and temperature/battery drift for a 5-minute job to start the real performance record.",
].forEach(t => ch.push(B(t)));
ch.push(H2("14.2 Prioritised plan"));
ch.push(table([1300, 4300, 4038], ["Priority", "Work", "Exit criterion"], [
  ["1", "Real two-device acceptance test (above)", "Phase 1 success criteria all observed on hardware"],
  ["2", "ONNX Runtime backend with a small open model", "Same bit/quality checks adapted for AI output; memory and time per tile measured"],
  ["3", "TLS, persistence (SQLite), secret handling (A1–A3)", "Audit items closed with tests"],
  ["4", "Speed-aware scheduler and tile sizing", "Measured makespan improvement on heterogeneous devices"],
  ["5", "Native Android worker (Kotlin/NDK) and accelerator detection", "Runs as a background service with thermal monitoring"],
  ["6", "Video pipeline with a real model and coherence evaluation", "Quantified temporal consistency"],
  ["7", "Open-source release hygiene, community docs", "Contribution guide, CI running this suite"],
], -1));
ch.push(gap());

// ---------- 15 ----------
ch.push(H1("15. Deliverables and Limitations"));
ch.push(table([3600, 6038], ["Deliverable", "Contents"], [
  ["CINECLUSTER_CloudDynasty_Phase1.zip", "cinecluster/ runtime · tests/ (35) · demo/ (script + captured outputs) · branding/ · docs/ (figures, evidence logs) · README · LICENSE · this report (DOCX + PDF)"],
  ["demo/output/", "Stitched image, GIF and MP4 video, dashboard screenshots, metrics.json, demo_log.txt"],
  ["docs/evidence/", "Five full test logs, demo log and metrics, environment record"],
]));
ch.push(gap());
ch.push(H2("15.1 Limitations (complete list)"));
[
  "Not AI generation; not tested on a phone; Android/Termux path unverified; no native app; no GPU/NPU execution.",
  "Verified only on Linux, Python 3.12, one core, loopback networking. Windows/macOS untested.",
  "No performance gain demonstrated; energy and cost per video not measured.",
  "Plain-HTTP security model suitable only for trusted LANs; controller state not persisted.",
  "Temporal consistency verified only as a property of the procedural generator.",
].forEach(t => ch.push(B(t)));
ch.push(H2("15.2 Decision log"));
ch.push(table([1300, 8338], ["#", "Decision"], [
  ["D1", "Task-level distribution first; model-parallel inference deferred (matches brief)."],
  ["D2", "Pull-based scheduling with leases rather than push (NAT-friendly, self-balancing)."],
  ["D3", "Standard library + numpy + Pillow only, to maximise portability and allow offline build."],
  ["D4", "Deterministic non-AI backend so correctness is provable; AI backend is the next milestone."],
  ["D5", "Brand fonts referenced with local fallbacks; dashboard has zero external requests."],
]));

let toc = {}; try { toc = JSON.parse(fs.readFileSync(R + "docs/toc.json")); } catch (e) {}
const nb = { style: BorderStyle.NONE, size: 0, color: "FFFFFF" };
const dot = { style: BorderStyle.DOTTED, size: 4, color: LINE };
const tocCell = (txt, w, right) => new TableCell({ width: { size: w, type: WidthType.DXA },
  borders: { top: nb, left: nb, right: nb, bottom: dot }, margins: { top: 90, bottom: 90, left: 40, right: 40 },
  children: [new Paragraph({ alignment: right ? AlignmentType.RIGHT : AlignmentType.LEFT, spacing: { after: 0 },
    children: [new TextRun({ text: txt, font: right ? FONT : HF, size: right ? 21 : 24, color: right ? GREY : MID })] })] });
ch.splice(TOC_AT, 1, new Table({ width: { size: W, type: WidthType.DXA }, columnWidths: [8638, 1000],
  rows: H1S.map(t => new TableRow({ children: [tocCell(t, 8638, false), tocCell(String(toc[t] || ""), 1000, true)] })) }));
const heading = (size, color) => ({ run: { font: HF, size, bold: true, color }, paragraph: { spacing: { before: size > 28 ? 360 : 240, after: 120 }, keepNext: true } });
const doc = new Document({
  creator: "Cloud Dynasty", title: "CINECLUSTER Phase 1 Engineering Report", description: "Cloud Dynasty branded engineering report",
  styles: { default: { document: { run: { font: FONT, size: 21 } } },
    paragraphStyles: [
      { id: "Heading1", name: "Heading 1", basedOn: "Normal", next: "Normal", quickFormat: true, ...heading(34, MID), run: { font: HF, size: 34, bold: true, color: MID } },
      { id: "Heading2", name: "Heading 2", basedOn: "Normal", next: "Normal", quickFormat: true, ...heading(25, GOLD), run: { font: HF, size: 25, bold: true, color: GOLD } },
    ] },
  numbering: { config: [{ reference: "bul", levels: [{ level: 0, format: LevelFormat.BULLET, text: "•", alignment: AlignmentType.LEFT,
    style: { paragraph: { indent: { left: 540, hanging: 270 } } } }] }] },
  sections: [{ properties: { page: { size: { width: 11906, height: 16838 }, margin: { top: 1134, bottom: 1134, left: 1134, right: 1134 } } },
    headers: { default: new Header({ children: [new Paragraph({ border: { bottom: { style: BorderStyle.SINGLE, size: 4, color: LINE, space: 4 } },
      children: [new TextRun({ text: "CINECLUSTER · a Cloud Dynasty venture", font: FONT, size: 16, color: GREY })] })] }) },
    footers: { default: new Footer({ children: [new Paragraph({ alignment: AlignmentType.CENTER, children: [
      new TextRun({ text: "Beyond Boundaries, Beyond Time  ·  Page ", font: FONT, size: 16, color: GREY }),
      new TextRun({ children: [PageNumber.CURRENT], font: FONT, size: 16, color: GREY })] })] }) },
    children: ch }],
});
Packer.toBuffer(doc).then(b => { fs.writeFileSync(R + "CINECLUSTER_Phase1_Report.docx", b); console.log("docx written", b.length); });
