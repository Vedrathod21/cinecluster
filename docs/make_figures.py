import json, os
import matplotlib
matplotlib.use("Agg")
import matplotlib.pyplot as plt
from matplotlib.patches import FancyBboxPatch, Polygon, Circle, Arc

R = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
OUT = os.path.join(R, "docs", "figures"); os.makedirs(OUT, exist_ok=True)
BLK, MID, SUR, IVO, MUT, SIL, PLA, GOLD, BLUE, VIO, BOR = ("#030509", "#080F1D", "#101827", "#F4F3EF", "#929CAB",
    "#D9E0E8", "#AAB7C8", "#C8A96B", "#315D91", "#6550A0", "#252F3D")
plt.rcParams["font.family"] = "DejaVu Serif"

def canvas(w, h):
    f, a = plt.subplots(figsize=(w, h), dpi=200); f.patch.set_facecolor(BLK); a.set_facecolor(BLK)
    a.set_xlim(0, w * 10); a.set_ylim(0, h * 10); a.set_aspect("equal"); a.axis("off"); return f, a

def box(a, x, y, w, h, text, ec=PLA, fc=SUR, tc=IVO, fs=8, lw=1.0):
    a.add_patch(FancyBboxPatch((x, y), w, h, boxstyle="round,pad=0,rounding_size=2", fc=fc, ec=ec, lw=lw))
    a.text(x + w / 2, y + h / 2, text, ha="center", va="center", color=tc, fontsize=fs, linespacing=1.3)

# logo
f, a = canvas(2, 2); a.set_xlim(0, 120); a.set_ylim(120, 0)
a.add_patch(Circle((60, 60), 54, fill=False, ec=PLA, lw=1.4)); a.add_patch(Circle((60, 60), 48, fill=False, ec=BLUE, lw=.8, ls=(0, (2, 5))))
a.add_patch(Polygon([(30, 78), (38, 46), (50, 64), (60, 36), (70, 64), (82, 46), (90, 78)], fc="#C8A96B44", ec=GOLD, lw=1.6, joinstyle="round"))
import numpy as np
xs = np.linspace(28, 92, 80); a.plot(xs, 86 - 5 * np.sin((xs - 28) / 64 * 4 * np.pi), color=SIL, lw=1.8)
a.add_patch(Polygon([(60, 18), (62, 24), (68, 26), (62, 28), (60, 34), (58, 28), (52, 26), (58, 24)], fc=SIL, ec="none"))
f.savefig(f"{OUT}/logo.png", facecolor=BLK, bbox_inches="tight", pad_inches=.05); plt.close(f)

# architecture
f, a = canvas(9, 7.2)
a.text(45, 70, "CINECLUSTER · SYSTEM ARCHITECTURE", ha="center", color=GOLD, fontsize=10, family="DejaVu Sans Mono")
layers = [
 ("L1  CENTRAL CONTROL PLATFORM", "Web dashboard (Cloud Dynasty UI)  ·  REST API  ·  admin-secret job submission", "BUILT + TESTED", GOLD),
 ("L2  DISTRIBUTED ORCHESTRATION", "UDP discovery · HMAC pairing · pull scheduler (LPT) · leases · requeue · thermal/battery gate", "BUILT + TESTED", GOLD),
 ("L3  COMPUTE NODES (workers)", "Python worker tested on Linux only  |  Windows/macOS untested  |  Android (Termux) UNVERIFIED  |  Kotlin app NOT BUILT", "PARTIAL", PLA),
 ("L4  AI COMPUTING ENGINE", "Backend registry · 'procedural' (non-AI, deterministic)  |  ONNX / PyTorch / llama.cpp backends = NOT BUILT", "PARTIAL", PLA),
 ("L5  CINEMATIC OUTPUT PIPELINE", "Tile stitching (bit-exact) · frame sequences · GIF + MP4 (ffmpeg)  |  temporal consistency by construction only", "BUILT (EXPERIMENTAL)", BLUE),
]
y = 56
for t, d, s, c in layers:
    box(a, 4, y, 82, 10.5, "", ec=c, fc=SUR)
    a.text(7, y + 7.2, t, color=IVO, fontsize=8.5, fontweight="bold", va="center")
    a.text(7, y + 3.0, d, color=MUT, fontsize=6.2, va="center")
    a.text(83, y + 7.2, s, color=c, fontsize=6.5, ha="right", va="center", family="DejaVu Sans Mono")
    y -= 12.2
a.annotate("", xy=(45, 4), xytext=(45, 6.5), arrowprops=dict(arrowstyle="-", color=BOR))
a.text(45, 2.5, "Task-level distribution (one tile / frame per task).  Model-parallel inference: NOT implemented.", ha="center", color=MUT, fontsize=6.8, style="italic")
f.savefig(f"{OUT}/architecture.png", facecolor=BLK, bbox_inches="tight", pad_inches=.1); plt.close(f)

# sequence
f, a = canvas(9, 6.2)
a.text(45, 59, "PAIRING AND TASK LIFECYCLE", ha="center", color=GOLD, fontsize=10, family="DejaVu Sans Mono")
cols = {"Operator": 10, "Controller": 38, "Worker": 66}
for n, x in cols.items():
    box(a, x - 9, 50, 18, 6, n, ec=GOLD); a.plot([x, x], [4, 50], color=BOR, lw=1, ls="--")
steps = [("Worker", "Controller", "UDP probe (discovery)", 46), ("Controller", "Worker", "announce {http_port}", 42),
         ("Worker", "Controller", "register + HMAC(secret,name,ts)", 38), ("Controller", "Worker", "node_id + session token", 34),
         ("Operator", "Controller", "POST /api/jobs (admin secret)", 30), ("Worker", "Controller", "poll (long-poll, telemetry)", 26),
         ("Controller", "Worker", "lease task (largest-first)", 22), ("Worker", "Controller", "heartbeat(task_id) extends lease", 18),
         ("Worker", "Controller", "result: PNG + sha256", 14), ("Controller", "Operator", "validate, stitch, output ready", 10)]
for s, d, t, yy in steps:
    x0, x1 = cols[s], cols[d]
    a.annotate("", xy=(x1, yy), xytext=(x0, yy), arrowprops=dict(arrowstyle="->", color=PLA, lw=1))
    a.text((x0 + x1) / 2, yy + 1.2, t, ha="center", color=IVO, fontsize=6.6)
a.text(45, 5.5, "If a lease expires: task is requeued (max 3 attempts), then the job fails.", ha="center", color=MUT, fontsize=6.6, style="italic")
f.savefig(f"{OUT}/sequence.png", facecolor=BLK, bbox_inches="tight", pad_inches=.1); plt.close(f)

# knowledge graph
f, a = canvas(9, 7.2)
a.text(45, 69, "PROJECT KNOWLEDGE GRAPH (condensed)", ha="center", color=GOLD, fontsize=10, family="DejaVu Sans Mono")
N = {"Distributed\nSystems Eng": (14, 54, BLUE), "AI/ML Eng": (45, 62, VIO), "Android Eng": (76, 54, BLUE),
     "QA / Security": (14, 18, GOLD), "UI/UX Dev": (76, 18, GOLD),
     "Scheduler\n+ leases": (14, 38, SUR), "Backend\nregistry": (45, 48, SUR), "Worker\nruntime": (76, 38, SUR),
     "Dashboard": (76, 4, SUR), "Test suite\n(35 tests)": (14, 4, SUR), "Thermal / battery\ngate": (45, 22, SUR),
     "Risk: thermal,\nGPU fragmentation": (45, 5, "#6b2a2a")}
E = [("Distributed\nSystems Eng", "Scheduler\n+ leases", "builds"), ("AI/ML Eng", "Backend\nregistry", "builds"),
     ("Android Eng", "Worker\nruntime", "ports (unverified)"), ("UI/UX Dev", "Dashboard", "builds"),
     ("QA / Security", "Test suite\n(35 tests)", "writes"), ("Test suite\n(35 tests)", "Scheduler\n+ leases", "validates"),
     ("Scheduler\n+ leases", "Thermal / battery\ngate", "uses"), ("Worker\nruntime", "Backend\nregistry", "calls"),
     ("Risk: thermal,\nGPU fragmentation", "Thermal / battery\ngate", "mitigated by"), ("Worker\nruntime", "Scheduler\n+ leases", "polls")]
for s, d, l in E:
    (x0, y0, _), (x1, y1, _) = N[s], N[d]
    a.annotate("", xy=(x1, y1), xytext=(x0, y0), arrowprops=dict(arrowstyle="->", color=MUT, lw=.8, shrinkA=39, shrinkB=39))
    a.text((x0 + x1) / 2, (y0 + y1) / 2 + 1, l, color=PLA, fontsize=5.5, ha="center", style="italic")
for k, (x, y, c) in N.items():
    a.add_patch(Circle((x, y), 5.4, fc=c, ec=PLA, lw=.9, zorder=3)); a.text(x, y, k, ha="center", va="center", color=IVO, fontsize=4.9, zorder=4)
f.savefig(f"{OUT}/knowledge_graph.png", facecolor=BLK, bbox_inches="tight", pad_inches=.1); plt.close(f)

# real distribution chart from demo metrics
m = json.load(open(f"{R}/demo/output/metrics.json"))
f, ax = plt.subplots(figsize=(6.6, 3.2), dpi=200); f.patch.set_facecolor(BLK); ax.set_facecolor(MID)
labs, vals = ["image job\n(16 tiles)", "video job\n(24 frames)"], [m["image_job"]["per_node"], m["video_job"]["per_node"]]
names = sorted({k for v in vals for k in v}); cols = {names[0]: GOLD, names[-1]: BLUE}
bot = [0, 0]
for n in names:
    h = [v.get(n, 0) for v in vals]; ax.bar(labs, h, bottom=bot, color=cols[n], label=n, width=.5, edgecolor=BLK)
    for i, hv in enumerate(h): ax.text(i, bot[i] + hv / 2, str(hv), ha="center", va="center", color=BLK if cols[n] == GOLD else IVO, fontsize=9, fontweight="bold")
    bot = [b + x for b, x in zip(bot, h)]
ax.set_ylabel("tasks completed", color=SIL, fontsize=8); ax.tick_params(colors=SIL, labelsize=8)
for s in ax.spines.values(): s.set_color(BOR)
ax.legend(facecolor=SUR, edgecolor=BOR, labelcolor=IVO, fontsize=7)
ax.set_title("Measured: tasks per node in the demo run\n(phone-sim = +350 ms/task emulated slowness)", color=GOLD, fontsize=8.5)
f.savefig(f"{OUT}/distribution.png", facecolor=BLK, bbox_inches="tight"); plt.close(f)
print("figures ok", os.listdir(OUT))

# cover banner
f, a = canvas(9, 3.2); a.set_xlim(0, 90); a.set_ylim(32, 0)
import numpy as np
rng = np.random.default_rng(7)
a.scatter(rng.uniform(0, 90, 160), rng.uniform(0, 32, 160), s=rng.uniform(.2, 2.2, 160), c=SIL, alpha=.6, lw=0)
for i, (c, al) in enumerate(((BLUE, .18), (VIO, .14), (GOLD, .06))):
    xs = np.linspace(0, 90, 200); a.fill_between(xs, 32, 22 + 3 * np.sin(xs / 9 + i * 1.7) + i * 2, color=c, alpha=al, lw=0)
a.add_patch(Circle((16, 16), 9, fill=False, ec=PLA, lw=1.0))
a.add_patch(Polygon([(10.5, 20), (12, 12.5), (14.5, 16.5), (16, 10.5), (17.5, 16.5), (20, 12.5), (21.5, 20)], fc="#C8A96B44", ec=GOLD, lw=1.2))
a.text(30, 14.5, "CINECLUSTER", color=IVO, fontsize=26, va="center", family="DejaVu Serif")
a.text(30.3, 20.5, "A  C L O U D   D Y N A S T Y   V E N T U R E", color=GOLD, fontsize=7, va="center", family="DejaVu Sans Mono")
a.text(30.3, 25.5, "Beyond Boundaries. Beyond Time.", color=PLA, fontsize=9, va="center", style="italic")
f.savefig(f"{OUT}/cover.png", facecolor=BLK, bbox_inches="tight", pad_inches=0.05); plt.close(f)
