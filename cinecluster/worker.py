"""CINECLUSTER worker node: discover -> pair -> pull tasks -> execute -> return.
Pure Python + numpy + Pillow, so it can run on Linux, Windows/macOS and
(unverified on real hardware) Android via Termux."""
import base64
import hashlib
import io
import json
import threading
import time
import urllib.error
import urllib.request

from PIL import Image

from . import backends, resources
from .discovery import discover
from .protocol import DEFAULT_DISCOVERY_PORT, make_proof


class Worker:
    def __init__(self, name, secret, controller_url=None, discovery_addr="255.255.255.255",
                 discovery_port=DEFAULT_DISCOVERY_PORT, telemetry_fn=None,
                 speed_penalty_s=0.0, fault_mode=None, poll_wait=1.0, heartbeat_s=0.5,
                 thermal_limit_c=75.0, root="/"):
        self.name, self.secret, self.url = name, secret, controller_url
        self.discovery = (discovery_addr, discovery_port)
        self.telemetry_fn = telemetry_fn or (lambda: resources.telemetry(root))
        self.root = root
        self.speed_penalty_s, self.fault_mode = speed_penalty_s, fault_mode
        self.poll_wait, self.heartbeat_s = poll_wait, heartbeat_s
        self.thermal_limit_c = thermal_limit_c
        self.stop_evt = threading.Event()
        self.node_id = self.token = None
        self.tasks_done = 0
        self.current_task_id = None
        self.thread = None
        self.error = None

    # ---- http ----
    def _post(self, path, body, auth=True, timeout=30):
        req = urllib.request.Request(self.url + path, json.dumps(body).encode(),
                                     {"Content-Type": "application/json"})
        if auth and self.token:
            req.add_header("Authorization", "Bearer " + self.token)
        with urllib.request.urlopen(req, timeout=timeout) as r:
            return json.loads(r.read())

    def benchmark(self):
        b = backends.get_backend("procedural")
        t0 = time.perf_counter()
        b.render({"width": 96, "height": 54, "seed": 0})
        return round((time.perf_counter() - t0) * 1000, 2)

    def connect(self):
        while not self.url and not self.stop_evt.is_set():
            found = discover(*self.discovery, timeout=1.5)
            if found:
                self.url = found[0]["url"]
            else:
                self.stop_evt.wait(0.5)
        ts, proof = make_proof(self.secret, self.name)
        r = self._post("/api/register", {
            "name": self.name, "ts": ts, "proof": proof,
            "platform": resources.detect_platform(),
            "resources": resources.describe(self.root),
            "backends": backends.available(), "bench_ms": self.benchmark(),
            "telemetry": self.telemetry_fn()}, auth=False)
        self.node_id, self.token = r["node_id"], r["token"]

    # ---- lifecycle ----
    def start(self):
        self.thread = threading.Thread(target=self._run, daemon=True)
        self.thread.start()
        return self

    def stop(self):
        self.stop_evt.set()

    def join(self, t=5):
        if self.thread:
            self.thread.join(t)

    def _heartbeats(self):
        while not self.stop_evt.wait(self.heartbeat_s):
            try:
                self._post("/api/heartbeat", {"node_id": self.node_id,
                                              "task_id": self.current_task_id,
                                              "telemetry": self.telemetry_fn()}, timeout=5)
            except (urllib.error.URLError, OSError, ValueError):
                pass

    def _run(self):
        try:
            self.connect()
            threading.Thread(target=self._heartbeats, daemon=True).start()
            while not self.stop_evt.is_set():
                try:
                    tel = self.telemetry_fn()
                    if tel.get("temp_c") is not None and tel["temp_c"] >= self.thermal_limit_c:
                        self.stop_evt.wait(self.poll_wait)   # local thermal guard
                        continue
                    r = self._post("/api/poll", {"node_id": self.node_id, "telemetry": tel,
                                                 "wait": self.poll_wait},
                                   timeout=self.poll_wait + 10)
                    task = r.get("task")
                    if not task:
                        if r.get("reason") == "throttled":
                            self.stop_evt.wait(self.poll_wait)
                        continue
                    if self.fault_mode == "drop_result":     # test hook: die mid-task
                        self.stop_evt.set()
                        return
                    self._execute(task)
                except urllib.error.HTTPError as e:
                    if e.code == 401:
                        self.connect()                       # controller restarted -> re-pair
                    else:
                        self.stop_evt.wait(0.5)
                except (urllib.error.URLError, OSError, ValueError):
                    self.stop_evt.wait(0.5)
        except Exception as e:      # noqa: BLE001
            self.error = repr(e)

    def _execute(self, task):
        t0 = time.perf_counter()
        body = {"node_id": self.node_id, "task_id": task["id"]}
        self.current_task_id = task["id"]
        try:
            arr = backends.get_backend(task["payload"]["backend"]).render(task["payload"])
            if self.speed_penalty_s:
                time.sleep(self.speed_penalty_s)             # simulated slow device
            buf = io.BytesIO()
            Image.fromarray(arr, "RGB").save(buf, "PNG", compress_level=1)
            png = buf.getvalue()
            body.update(ok=True, png_b64=base64.b64encode(png).decode(),
                        sha256=hashlib.sha256(png).hexdigest(),
                        render_ms=round((time.perf_counter() - t0) * 1000, 2))
        except Exception as e:      # noqa: BLE001
            body.update(ok=False, error=repr(e))
        try:
            self._post("/api/result", body)
            self.tasks_done += 1
        finally:
            self.current_task_id = None
