"""CINECLUSTER Phase-1 demo. Real OS processes + real sockets on ONE machine:
 controller  <-UDP discovery + HTTP->  worker 'laptop-sim' and worker 'phone-sim'.
'phone-sim' adds a fixed sleep per task to EMULATE a slower device; this is a
scheduling demonstration, not a measurement of real phone hardware."""
import hashlib, io, json, os, subprocess, sys, time, urllib.request
import numpy as np
from PIL import Image

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
sys.path.insert(0, ROOT)
from cinecluster import backends  # noqa: E402

OUT = os.path.join(ROOT, "demo", "output")
os.makedirs(OUT, exist_ok=True)
SECRET = "dynasty-demo"
LOG = []


def log(*a):
    line = " ".join(str(x) for x in a)
    print(line, flush=True)
    LOG.append(line)


def get(url):
    return json.loads(urllib.request.urlopen(url, timeout=10).read())


def submit(url, kind, params):
    req = urllib.request.Request(url + "/api/jobs", json.dumps({"kind": kind, "params": params}).encode(),
                                 {"Authorization": "Bearer " + SECRET, "Content-Type": "application/json"})
    return json.loads(urllib.request.urlopen(req).read())["job_id"]


def wait(url, jid, timeout=180):
    t0 = time.time()
    while time.time() - t0 < timeout:
        j = get(f"{url}/api/jobs/{jid}")
        if j["status"] != "running":
            return j
        time.sleep(0.2)
    raise TimeoutError(jid)


procs = []
try:
    ctl = subprocess.Popen([sys.executable, "-m", "cinecluster", "controller", "--host", "127.0.0.1",
                            "--port", "0", "--discovery-port", "0", "--secret", SECRET,
                            "--out-dir", os.path.join(OUT, "controller_store")],
                           cwd=ROOT, stdout=subprocess.PIPE, text=True)
    procs.append(ctl)
    kv = dict(p.split("=") for p in ctl.stdout.readline().split()[1:])
    url, dport = kv["url"], kv["discovery_port"]
    log("controller up:", url, "| UDP discovery port", dport)
    for name, pen in (("laptop-sim", "0"), ("phone-sim", "0.35")):
        procs.append(subprocess.Popen([sys.executable, "-m", "cinecluster", "worker", "--name", name,
                                       "--secret", SECRET, "--discovery-addr", "127.0.0.1",
                                       "--discovery-port", dport, "--speed-penalty", pen], cwd=ROOT))
    t0 = time.time()
    while get(url + "/api/status")["metrics"]["connected_devices"] < 2:
        if time.time() - t0 > 30:
            raise RuntimeError("workers did not pair")
        time.sleep(0.2)
    log("both workers discovered + paired in %.2fs" % (time.time() - t0))

    # ---- Stage 1: distributed image ----
    W, H, TILES, SEED = 960, 540, 16, 11
    t = time.time()
    jid = submit(url, "image", {"width": W, "height": H, "tiles": TILES, "seed": SEED})
    j = wait(url, jid)
    dist_s = time.time() - t
    png = urllib.request.urlopen(f"{url}/api/jobs/{jid}/output").read()
    open(os.path.join(OUT, "cinecluster_image_distributed.png"), "wb").write(png)
    t = time.time()
    ref = backends.get_backend("procedural").render({"width": W, "height": H, "seed": SEED})
    single_s = time.time() - t
    got = np.array(Image.open(io.BytesIO(png)).convert("RGB"))
    identical = bool(np.array_equal(got, ref))
    log(f"image {W}x{H} in {TILES} tiles: status={j['status']} per_node={j['per_node']}")
    log(f"  distributed wall time {dist_s:.2f}s | single-process render {single_s:.2f}s")
    log(f"  distributed output bit-identical to single-node render: {identical}")

    # ---- Stage 2: video frames ----
    t = time.time()
    vid = submit(url, "video", {"width": 480, "height": 270, "frames": 24, "fps": 12, "seed": 11})
    vj = wait(url, vid)
    vid_s = time.time() - t
    for ext, name in (("gif", "gif"), ("mp4", "mp4")):
        try:
            data = urllib.request.urlopen(f"{url}/api/jobs/{vid}/{name}").read()
            open(os.path.join(OUT, f"cinecluster_video.{ext}"), "wb").write(data)
        except Exception as e:  # noqa: BLE001
            log("  output", name, "unavailable:", e)
    log(f"video 24 frames 480x270: status={vj['status']} per_node={vj['per_node']} wall={vid_s:.2f}s")

    status = get(url + "/api/status")
    json.dump({"status": status, "image_job": j, "video_job": vj,
               "timings": {"image_distributed_s": round(dist_s, 3), "image_single_process_s": round(single_s, 3),
                           "video_distributed_s": round(vid_s, 3)},
               "image_bit_identical_to_single_node": identical},
              open(os.path.join(OUT, "metrics.json"), "w"), indent=2)
    log("impact metrics:", json.dumps(status["metrics"]))

    # ---- Stage 3: dashboard screenshot (real render of the served page) ----
    try:
        from playwright.sync_api import sync_playwright
        with sync_playwright() as p:
            b = p.chromium.launch()
            for tag, vp in (("desktop", {"width": 1200, "height": 1500}), ("mobile", {"width": 390, "height": 1700})):
                pg = b.new_page(viewport=vp)
                pg.goto(url + "/")
                pg.wait_for_timeout(1800)
                pg.screenshot(path=os.path.join(OUT, f"dashboard_{tag}.png"), full_page=False)
            b.close()
        log("dashboard screenshots captured")
    except Exception as e:  # noqa: BLE001
        log("screenshot skipped:", e)
    ok = identical and j["status"] == "done" and vj["status"] == "done"
    log("DEMO RESULT:", "PASS" if ok else "FAIL")
finally:
    for p in procs:
        p.terminate()
    if procs and procs[0].stdout:
        procs[0].stdout.close()
    for p in procs:
        try:
            p.wait(5)
        except subprocess.TimeoutExpired:
            p.kill()
    open(os.path.join(OUT, "demo_log.txt"), "w").write("\n".join(LOG) + "\n")
sys.exit(0 if ok else 1)
