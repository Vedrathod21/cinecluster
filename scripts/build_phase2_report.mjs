import fs from "node:fs";
import path from "node:path";
import {
  AlignmentType,
  BorderStyle,
  Document,
  Footer,
  Header,
  HeadingLevel,
  Packer,
  PageBreak,
  PageNumber,
  Paragraph,
  ShadingType,
  Table,
  TableCell,
  TableRow,
  TextRun,
  WidthType,
} from "docx";
import PDFDocument from "pdfkit";

const benchmarks = JSON.parse(
  fs.readFileSync("docs/evidence/benchmarks_phase2.json", "utf8")
);

const runSummaries = [1, 2, 3, 4, 5].map((i) => {
  const txt = fs.readFileSync(`docs/evidence/test_run_${i}.txt`, "utf8");
  const getNum = (key) => {
    const m = txt.match(new RegExp(`^# ${key} ([0-9.]+)`, "m"));
    return m ? m[1] : "?";
  };
  return {
    run: i,
    tests: getNum("tests"),
    pass: getNum("pass"),
    fail: getNum("fail"),
    skipped: getNum("skipped"),
    duration_s: (Number(getNum("duration_ms")) / 1000).toFixed(2),
  };
});

// ---------------- DOCX GENERATION ----------------
const MID = "080F1D";
const GOLD = "8A6D2F";
const GREY = "5B6573";
const LINE = "C9D1DB";
const PALE = "EEF2F7";
const border = { style: BorderStyle.SINGLE, size: 4, color: LINE };
const borders = { top: border, bottom: border, left: border, right: border };

const P = (text, opts = {}) =>
  new Paragraph({
    spacing: { after: 120, line: 276 },
    ...opts,
    children: [new TextRun({ text, font: "Arial", size: 21 })],
  });

const H1 = (text, pb = false) =>
  new Paragraph({
    heading: HeadingLevel.HEADING_1,
    pageBreakBefore: pb,
    spacing: { before: 240, after: 120 },
    children: [new TextRun({ text, font: "Georgia", size: 32, bold: true, color: MID })],
  });

const H2 = (text) =>
  new Paragraph({
    heading: HeadingLevel.HEADING_2,
    spacing: { before: 180, after: 80 },
    children: [new TextRun({ text, font: "Georgia", size: 24, bold: true, color: GOLD })],
  });

function makeTable(widths, headers, rows) {
  const tw = widths.reduce((a, b) => a + b, 0);
  const mkCell = (txt, w, head, fill) =>
    new TableCell({
      width: { size: w, type: WidthType.DXA },
      borders,
      shading: head
        ? { type: ShadingType.CLEAR, fill: MID }
        : fill
          ? { type: ShadingType.CLEAR, fill }
          : undefined,
      margins: { top: 60, bottom: 60, left: 100, right: 100 },
      children: [
        new Paragraph({
          spacing: { after: 0 },
          children: [
            new TextRun({
              text: String(txt),
              font: "Arial",
              size: 18,
              bold: head,
              color: head ? "F4F3EF" : undefined,
            }),
          ],
        }),
      ],
    });

  return new Table({
    width: { size: tw, type: WidthType.DXA },
    columnWidths: widths,
    rows: [
      new TableRow({
        tableHeader: true,
        children: headers.map((h, i) => mkCell(h, widths[i], true, null)),
      }),
      ...rows.map(
        (r, ri) =>
          new TableRow({
            cantSplit: true,
            children: r.map((c, i) => mkCell(c, widths[i], false, ri % 2 ? PALE : null)),
          })
      ),
    ],
  });
}

const statusRows = [
  ["Controller + SQLite WAL persistence + crash recovery", "VERIFIED", "node:sqlite transactions + restart recovery test"],
  ["Security: scrypt auth, Bearer sessions, rate limit, replay nonces", "VERIFIED", "Auth + rate-limit + replay + audit tests"],
  ["Authenticated TLS + SHA-256 certificate pinning", "VERIFIED", "HTTPS server + pinned worker + bad-pin rejection test"],
  ["Deterministic procedural generator (1..64 tile splits)", "VERIFIED", "Bit-exact pixel equality vs single-node render"],
  ["ONNX Runtime backend (cine-neural-v1)", "VERIFIED", "onnxruntime-node CPU provider executes real .onnx graph"],
  ["Diffusion weights (sd-turbo-onnx) & PyTorch backend", "NOT IMPLEMENTED / BLOCKED", "Weights/torch not installed; strictly refuses procedural fallback"],
  ["GPU / NPU accelerator execution", "NOT IMPLEMENTED", "CUDA/TensorRT unavailable in sandbox (cpu provider only)"],
  ["Adaptive EWMA vs LPT scheduler & multi-worker benchmarks", "EXECUTED / MEASURED", "6 benchmark configurations recorded in benchmarks_phase2.json"],
  ["Termux Python worker diagnostics (--check)", "TESTED", "Executed on Linux Python 3.11.2 sandbox"],
  ["Physical Android Wi-Fi acceptance & Kotlin APK build", "BLOCKED", "No physical Android phone or Android SDK in sandbox"],
  ["Electrical power measurement (Watts / Wh)", "NOT IMPLEMENTED", "power_watts: null; requires external power meter"],
];

const children = [
  new Paragraph({
    spacing: { before: 200, after: 80 },
    children: [
      new TextRun({
        text: "CINECLUSTER — Phase 2 Engineering Report",
        font: "Georgia",
        size: 40,
        bold: true,
        color: MID,
      }),
    ],
  }),
  new Paragraph({
    spacing: { after: 200 },
    children: [
      new TextRun({
        text: "AI-Enabled, Security-Hardened, Persistent Distributed Cinema Runtime · Cloud Dynasty",
        font: "Georgia",
        size: 24,
        italics: true,
        color: GREY,
      }),
    ],
  }),
  makeTable([2600, 7000], ["Field", "Value"], [
    ["Version / Date", "0.2.0 (Phase 2) · 11 December 2026"],
    ["Runtime Stack", `Node.js ${benchmarks.environment.node}, TypeScript, Express, node:sqlite, onnxruntime-node, pngjs, gifenc`],
    ["Sandbox Hardware", `${benchmarks.environment.platform}/${benchmarks.environment.arch}, ${benchmarks.environment.cpu_cores} cores, ${benchmarks.environment.total_ram_mb} MB RAM`],
    ["Test Evidence", "5 consecutive runs: 31 passed, 0 failed, 1 hardware-blocked skip per run"],
  ]),
  new Paragraph({ children: [new PageBreak()] }),

  H1("1. Executive Summary & Honest Capability Matrix"),
  P("Phase 2 upgrades CINECLUSTER from an in-memory, plain-HTTP Phase 1 prototype into a persistent, security-hardened distributed runtime with real ONNX Runtime neural inference, atomic SQLite lease recovery, hardware-aware adaptive scheduling, Termux/Android worker tooling, and an authenticated Cloud Dynasty operational dashboard."),
  makeTable([3800, 2100, 3700], ["Capability", "Status", "Supporting Evidence"], statusRows),

  H1("2. Reliability & Security Remediation"),
  P("All six Phase 1 security findings (A1–A6) and concurrency edge cases were resolved and covered by automated regression gates. Secrets are never embedded in client JavaScript or CLI arguments; status, job, output, model, and audit endpoints enforce Bearer session authentication."),
  P("SQLite WAL persistence (src/db.ts) stores nodes, jobs, outputs, tasks, task attempts, sessions, replay nonces, and audit logs inside BEGIN IMMEDIATE transactions. Stale worker results, mismatched heartbeats, and duplicate idempotency keys are rejected atomically."),

  H1("3. Real AI Engine & Distributed Partitioning"),
  P("The modular backend registry supports procedural, onnx (onnxruntime-node), and pytorch (honest runtime probe). A verified 3-layer ONNX MLP shader (models/cine_neural_shader.onnx) executes real C++ ONNX Runtime inference on the CPU execution provider. Large diffusion weights (sd-turbo-onnx) are declared in models/manifest.json and strictly refuse to fall back to procedural rendering when absent."),
  P("Supported partitioning strategies are tiled_exact (bit-identical pixel-local splits), tiled_overlap (linear feather blending across overlap_px margins), full_image (no spatial split), and video_sequence (temporal coherence verified via adjacent vs distant frame L1 delta)."),

  H1("4. Automated Test Suite (5 Consecutive Runs)"),
  makeTable(
    [1400, 1400, 1400, 1400, 1800, 2200],
    ["Run", "Total", "Passed", "Failed", "Skipped (HW)", "Duration (s)"],
    runSummaries.map((r) => [r.run, r.tests, r.pass, r.fail, r.skipped, r.duration_s])
  ),

  H1("5. Performance & Resource Benchmarks (Measured)"),
  P("All benchmarks ran on a single Linux host (4 cores). Because workers share local CPU/RAM and incur HTTP + PNG serialization overhead, measured single-host speedup is below 1.0x (0.23x–0.39x). Multi-device speed-up requires separate physical hosts. Electrical Watts were not measured (power_watts: null)."),
  makeTable(
    [2800, 1200, 1200, 1400, 1400, 1600],
    ["Benchmark Case", "Model", "Single (ms)", "Dist (ms)", "Speedup", "Worker Split"],
    benchmarks.results.map((b) => [
      b.name,
      b.model,
      b.single_device_ms,
      b.distributed_ms,
      b.speedup,
      JSON.stringify(b.per_node),
    ])
  ),

  H1("6. Android / Hardware Blockers"),
  P("Both Termux Python worker scripts (android/termux/) and a native Kotlin foreground-service worker project (android/native/) are included. Termux --check diagnostics passed on Linux Python 3.11.2, while physical Android phone execution and Android SDK APK compilation remain BLOCKED due to the absence of physical phone hardware and Android SDK in the container."),
];

const doc = new Document({
  creator: "Cloud Dynasty",
  title: "CINECLUSTER Phase 2 Engineering Report",
  sections: [
    {
      headers: {
        default: new Header({
          children: [
            new Paragraph({
              children: [
                new TextRun({
                  text: "CINECLUSTER Phase 2 · Cloud Dynasty",
                  font: "Arial",
                  size: 16,
                  color: GREY,
                }),
              ],
            }),
          ],
        }),
      },
      footers: {
        default: new Footer({
          children: [
            new Paragraph({
              alignment: AlignmentType.CENTER,
              children: [
                new TextRun({ text: "Beyond Boundaries, Beyond Time · Page ", font: "Arial", size: 16, color: GREY }),
                new TextRun({ children: [PageNumber.CURRENT], font: "Arial", size: 16, color: GREY }),
              ],
            }),
          ],
        }),
      },
      children,
    },
  ],
});

const docxBuf = await Packer.toBuffer(doc);
fs.writeFileSync("CINECLUSTER_Phase2_Report.docx", docxBuf);
console.log("Wrote CINECLUSTER_Phase2_Report.docx", docxBuf.length, "bytes");

// ---------------- PDF GENERATION ----------------
await new Promise((resolve, reject) => {
  const pdf = new PDFDocument({ margin: 50, size: "A4" });
  const stream = fs.createWriteStream("CINECLUSTER_Phase2_Report.pdf");
  pdf.pipe(stream);

  pdf.fontSize(22).fillColor("#080F1D").text("CINECLUSTER — Phase 2 Engineering Report");
  pdf.moveDown(0.3);
  pdf.fontSize(11).fillColor("#5B6573").text("Cloud Dynasty · AI-Enabled, Security-Hardened Distributed Cinema Runtime");
  pdf.moveDown(1);

  pdf.fontSize(14).fillColor("#080F1D").text("1. Honest Capability Matrix");
  pdf.moveDown(0.3);
  for (const [cap, stat, note] of statusRows) {
    pdf.fontSize(9.5).fillColor("#030509").text(`• [${stat}] ${cap} — ${note}`);
  }
  pdf.moveDown(0.8);

  pdf.fontSize(14).fillColor("#080F1D").text("2. Automated Test Suite (5 Consecutive Runs)");
  pdf.moveDown(0.3);
  for (const r of runSummaries) {
    pdf.fontSize(9.5).fillColor("#030509").text(
      `Run ${r.run}: total=${r.tests}, passed=${r.pass}, failed=${r.fail}, skipped=${r.skipped} (hardware-blocked), duration=${r.duration_s}s`
    );
  }
  pdf.moveDown(0.8);

  pdf.fontSize(14).fillColor("#080F1D").text("3. Benchmark Measurements (Single-Host Sandbox)");
  pdf.moveDown(0.3);
  for (const b of benchmarks.results) {
    pdf.fontSize(9.5).fillColor("#030509").text(
      `• ${b.name} (${b.model}, ${b.resolution}): single=${b.single_device_ms}ms, dist=${b.distributed_ms}ms, speedup=${b.speedup}x, eff=${b.efficiency}, split=${JSON.stringify(b.per_node)}`
    );
  }
  pdf.moveDown(0.5);
  pdf.fontSize(9).fillColor("#5B6573").text(
    "Note: power_watts = null (electrical energy not measured). Physical Android phone execution and Android SDK APK build are BLOCKED without physical device/SDK."
  );

  pdf.end();
  stream.on("finish", resolve);
  stream.on("error", reject);
});
console.log("Wrote CINECLUSTER_Phase2_Report.pdf");
