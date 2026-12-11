"""CINECLUSTER controller: node registry, pull-based scheduler, fault recovery,
HTTP API and dashboard. Standard library only."""
import base64
import hashlib
import hmac
import io
import json
import os
import re
import secrets
import threading
import time
from dataclasses import dataclass, field
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer

from PIL import Image

from . import __version__, jobs as jobmod
from .discovery import DiscoveryResponder
from .protocol import DEFAULT_DISCOVERY_PORT, new_id, verify_proof

MAX_BODY = 32 * 1024 * 1024


@dataclass
class Node:
    id: str
    name: str
    token: str
    platform: str = "unknown"
    resources: dict = field(default_factory=dict)
    backends: list = field(default_factory=list)
    bench_ms: float | None = None
    telemetry: dict = field(default_factory=dict)
    last_seen: float = 0.0
    online: bool = True
    current_task: str | None = None
    throttled: bool = False
    completed: int = 0
    failed: int = 0
    busy_ms: float = 0.0
    registered_at: float = 0.0


@dataclass
class Task:
    id: str
    job_id: str
    index: int
    payload: dict
    shape: tuple
    cost: int
    status: str = "queued"          # queued | leased | done | failed
    node_id: str | None = None
    attempts: int = 0
    lease_expires: float = 0.0
    result_png: bytes | None = None
    render_ms: float = 0.0
    error: str | None = None


@dataclass
class Job:
    id: str
    kind: str
    params: dict
    task_ids: list
    created: float
    status: str = "running"         # running | done | failed
    finished: float | None = None
    outputs: dict = field(default_factory=dict)   # name -> (mime, bytes)


class Controller:
    def __init__(self, host="127.0.0.1", port=0, discovery_port=DEFAULT_DISCOVERY_PORT,
                 secret=None, lease_s=30.0, node_timeout_s=10.0, max_attempts=3,
                 thermal_limit_c=75.0, min_battery_pct=15, out_dir=None, name="cinecluster"):
        self.secret = secret or secrets.token_urlsafe(12)
        self.host, self.port, self.discovery_port = host, port, discovery_port
        self.lease_s, self.node_timeout_s = lease_s, node_timeout_s
        self.max_attempts, self.thermal_limit_c = max_attempts, thermal_limit_c
        self.min_battery_pct, self.out_dir, self.name = min_battery_pct, out_dir, name
        self.lock = threading.RLock()
        self.cv = threading.Condition(self.lock)
        self.nodes, self.by_name = {}, {}
        self.tasks, self.jobs, self.queue = {}, {}, []
        self.requeues = 0
        self._stopping = False
        self.started = time.time()
        self.httpd = self.responder = None

    # ---------- lifecycle ----------
    def start(self):
        ctl = self

        class H(Handler):
            controller = ctl
        self.httpd = ThreadingHTTPServer((self.host, self.port), H)
        self.httpd.daemon_threads = True
        self.port = self.httpd.server_address[1]
        threading.Thread(target=self.httpd.serve_forever, daemon=True).start()
        self.responder = DiscoveryResponder("0.0.0.0" if self.host == "0.0.0.0" else self.host,
                                            self.discovery_port, self.port, self.name)
        self.discovery_port = self.responder.port
        self.responder.start()
        threading.Thread(target=self._reaper, daemon=True).start()
        if self.out_dir:
            os.makedirs(self.out_dir, exist_ok=True)
        return self

    @property
    def url(self):
        return f"http://{self.host}:{self.port}"

    def stop(self):
        with self.cv:
            self._stopping = True
            self.cv.notify_all()
        if self.responder:
            self.responder.stop()
        if self.httpd:
            self.httpd.shutdown()
            self.httpd.server_close()

    # ---------- node API ----------
    def register(self, body):
        name = str(body.get("name", ""))[:64]
        if not name or not verify_proof(self.secret, name, body.get("ts"), body.get("proof")):
            raise PermissionError("bad pairing proof")
        with self.lock:
            nid = self.by_name.get(name) or new_id("node")
            node = self.nodes.get(nid) or Node(id=nid, name=name, token="")
            node.token = secrets.token_hex(16)
            node.platform = str(body.get("platform", "unknown"))
            node.resources = body.get("resources", {})
            node.backends = list(body.get("backends", []))
            node.bench_ms = body.get("bench_ms")
            node.last_seen, node.online = time.time(), True
            node.registered_at = node.registered_at or time.time()
            self._update_gate(node, body.get("telemetry"))
            if node.current_task:       # re-pairing means the worker lost its in-flight task
                self._fail_or_requeue(self.tasks[node.current_task], "node re-registered")
            self.nodes[nid], self.by_name[name] = node, nid
            self.cv.notify_all()
            return {"node_id": nid, "token": node.token,
                    "lease_s": self.lease_s, "controller": self.name}

    def auth_node(self, node_id, token):
        node = self.nodes.get(node_id)
        if not node or not hmac.compare_digest(node.token, str(token or "")):
            raise PermissionError("bad node token")
        return node

    def _update_gate(self, node, tel):
        node.telemetry = tel or {}
        t = node.telemetry.get("temp_c")
        b, chg = node.telemetry.get("battery_pct"), node.telemetry.get("charging")
        hot = t is not None and t >= self.thermal_limit_c
        low = b is not None and b < self.min_battery_pct and not chg
        node.throttled = bool(hot or low)

    def heartbeat(self, node, body):
        with self.lock:
            node.last_seen, node.online = time.time(), True
            self._update_gate(node, body.get("telemetry"))
            # extend the lease only if the worker confirms it is really running that task
            if node.current_task and body.get("task_id") == node.current_task:
                self.tasks[node.current_task].lease_expires = time.time() + self.lease_s
            return {"ok": True}

    def poll(self, node, body):
        wait = min(max(float(body.get("wait", 0)), 0.0), 25.0)
        deadline = time.time() + wait
        with self.cv:
            while True:
                node.last_seen, node.online = time.time(), True
                self._update_gate(node, body.get("telemetry"))
                if node.throttled:
                    return {"task": None, "reason": "throttled"}
                task = self._pick(node)
                if task:
                    return {"task": {"id": task.id, "payload": task.payload,
                                     "lease_s": self.lease_s}}
                remaining = deadline - time.time()
                if remaining <= 0 or self._stopping:
                    return {"task": None, "reason": "empty"}
                self.cv.wait(min(remaining, 0.5))

    def _pick(self, node):
        """Largest-task-first (LPT) among tasks this node is capable of."""
        if node.current_task:
            return None
        best = None
        for tid in self.queue:
            t = self.tasks[tid]
            if t.payload["backend"] not in node.backends:
                continue
            if best is None or t.cost > best.cost:
                best = t
        if best:
            self.queue.remove(best.id)
            best.status, best.node_id = "leased", node.id
            best.attempts += 1
            best.lease_expires = time.time() + self.lease_s
            node.current_task = best.id
        return best

    def result(self, node, body):
        with self.cv:
            task = self.tasks.get(body.get("task_id"))
            if not task:
                raise KeyError("unknown task")
            if task.status in ("done", "failed"):
                return {"accepted": False, "reason": "task already " + task.status}
            if node.current_task == task.id:
                node.current_task = None
            ok, err, png = bool(body.get("ok")), body.get("error"), None
            if ok:
                try:
                    png = base64.b64decode(body["png_b64"])
                    if hashlib.sha256(png).hexdigest() != body.get("sha256"):
                        raise ValueError("sha256 mismatch")
                    img = Image.open(io.BytesIO(png))
                    img.load()
                    if img.size != tuple(task.shape):
                        raise ValueError(f"size {img.size} != expected {task.shape}")
                except Exception as e:      # noqa: BLE001 - any bad payload is a task failure
                    ok, err = False, f"invalid result: {e}"
            if not ok:
                node.failed += 1
                self._fail_or_requeue(task, err or "worker error")
                self.cv.notify_all()
                return {"accepted": False, "reason": "failure recorded"}
            task.status, task.result_png = "done", png
            task.render_ms = float(body.get("render_ms", 0))
            node.completed += 1
            node.busy_ms += task.render_ms
            self._maybe_finish(self.jobs[task.job_id])
            self.cv.notify_all()
            return {"accepted": True}

    def _fail_or_requeue(self, task, err):
        task.error = err
        node = self.nodes.get(task.node_id)
        if node and node.current_task == task.id:
            node.current_task = None
        if task.attempts >= self.max_attempts:
            task.status = "failed"
            job = self.jobs[task.job_id]
            job.status, job.finished = "failed", time.time()
        else:
            task.status, task.node_id = "queued", None
            self.queue.append(task.id)
            self.requeues += 1

    # ---------- jobs ----------
    def submit(self, kind, params):
        p = jobmod.validate(kind, params)
        with self.cv:
            job = Job(id=new_id("job"), kind=kind, params=p, task_ids=[], created=time.time())
            for i, (payload, shape, cost) in enumerate(jobmod.make_tasks(kind, p)):
                t = Task(id=new_id("t"), job_id=job.id, index=i, payload=payload,
                         shape=shape, cost=cost)
                self.tasks[t.id] = t
                job.task_ids.append(t.id)
                self.queue.append(t.id)
            self.jobs[job.id] = job
            self.cv.notify_all()
            return job.id

    def _maybe_finish(self, job):
        ts = [self.tasks[i] for i in job.task_ids]
        if job.status != "running" or any(t.status != "done" for t in ts):
            return
        p = job.params
        if job.kind == "image":
            png = jobmod.stitch([(t.payload["region"][0], t.result_png) for t in ts],
                                p["width"], p["height"])
            job.outputs["image"] = ("image/png", png)
        else:
            frames = [t.result_png for t in sorted(ts, key=lambda t: t.index)]
            job.outputs["gif"] = ("image/gif", jobmod.assemble_gif(frames, p["fps"]))
            mp4 = jobmod.assemble_mp4(frames, p["fps"])
            if mp4:
                job.outputs["mp4"] = ("video/mp4", mp4)
        job.status, job.finished = "done", time.time()
        if self.out_dir:
            for name, (mime, data) in job.outputs.items():
                ext = {"image": "png"}.get(name, name)
                with open(os.path.join(self.out_dir, f"{job.id}.{ext}"), "wb") as f:
                    f.write(data)

    # ---------- background ----------
    def _reaper(self):
        while not self._stopping:
            time.sleep(0.1)
            now = time.time()
            with self.cv:
                for t in self.tasks.values():
                    if t.status == "leased" and t.lease_expires < now:
                        self._fail_or_requeue(t, "lease expired")
                        self.cv.notify_all()
                for n in self.nodes.values():
                    if n.online and now - n.last_seen > self.node_timeout_s:
                        n.online = False

    # ---------- views ----------
    def node_view(self, n):
        age = time.time() - n.last_seen
        state = "offline" if not n.online else "throttled" if n.throttled \
            else "busy" if n.current_task else "idle"
        r = n.resources or {}
        return {"id": n.id, "name": n.name, "platform": n.platform, "state": state,
                "cores": (r.get("cpu") or {}).get("cores"),
                "ram_mb": (r.get("ram_mb") or {}).get("total"),
                "gpus": r.get("gpus", []), "temp_c": n.telemetry.get("temp_c"),
                "battery_pct": n.telemetry.get("battery_pct"), "bench_ms": n.bench_ms,
                "completed": n.completed, "failed": n.failed,
                "busy_s": round(n.busy_ms / 1000, 3), "last_seen_s": round(age, 1)}

    def job_view(self, j):
        ts = [self.tasks[i] for i in j.task_ids]
        done = sum(t.status == "done" for t in ts)
        end = j.finished or time.time()
        return {"id": j.id, "kind": j.kind, "status": j.status, "done": done, "total": len(ts),
                "elapsed_s": round(end - j.created, 3), "outputs": sorted(j.outputs),
                "params": j.params, "requeued_attempts": sum(max(t.attempts - 1, 0) for t in ts),
                "per_node": self._per_node(ts)}

    def _per_node(self, ts):
        out = {}
        for t in ts:
            if t.status == "done" and t.node_id is not None:
                out[self.nodes[t.node_id].name] = out.get(self.nodes[t.node_id].name, 0) + 1
        return out

    def metrics(self):
        done = [t for t in self.tasks.values() if t.status == "done"]
        frames = sum(1 for t in done if "frame" in t.payload) + \
            sum(1 for j in self.jobs.values() if j.kind == "image" and j.status == "done")
        return {"connected_devices": sum(n.online for n in self.nodes.values()),
                "registered_devices": len(self.nodes), "successful_tasks": len(done),
                "failed_tasks": sum(t.status == "failed" for t in self.tasks.values()),
                "requeues": self.requeues, "generated_frames": frames,
                "compute_hours_reported": round(sum(n.busy_ms for n in self.nodes.values())
                                                / 3.6e6, 6),
                "uptime_s": round(time.time() - self.started, 1)}

    def status(self):
        with self.lock:
            return {"version": __version__, "name": self.name,
                    "nodes": [self.node_view(n) for n in self.nodes.values()],
                    "jobs": [self.job_view(j) for j in sorted(self.jobs.values(),
                                                              key=lambda j: -j.created)][:30],
                    "metrics": self.metrics()}


class Handler(BaseHTTPRequestHandler):
    controller: Controller = None
    server_version = "CINECLUSTER/" + __version__

    def log_message(self, *a):
        pass

    def _send(self, code, body, ctype="application/json"):
        if not isinstance(body, (bytes, bytearray)):
            body = json.dumps(body).encode()
        self.send_response(code)
        self.send_header("Content-Type", ctype)
        self.send_header("Content-Length", str(len(body)))
        self.send_header("Cache-Control", "no-store")
        self.end_headers()
        self.wfile.write(body)

    def _bearer(self):
        h = self.headers.get("Authorization", "")
        return h[7:] if h.startswith("Bearer ") else ""

    def _body(self):
        n = int(self.headers.get("Content-Length") or 0)
        if n > MAX_BODY:
            raise ValueError("body too large")
        return json.loads(self.rfile.read(n) or b"{}")

    def do_GET(self):
        c = self.controller
        try:
            if self.path == "/":
                from .dashboard import HTML
                return self._send(200, HTML.encode(), "text/html; charset=utf-8")
            if self.path == "/api/status":
                return self._send(200, c.status())
            m = re.fullmatch(r"/api/jobs/([\w]+)(?:/(\w+))?", self.path)
            if m:
                with c.lock:
                    job = c.jobs.get(m.group(1))
                    if not job:
                        return self._send(404, {"error": "no such job"})
                    if not m.group(2):
                        return self._send(200, c.job_view(job))
                    name = m.group(2)
                    if name == "output":
                        name = "image" if job.kind == "image" else "gif"
                    if name not in job.outputs:
                        return self._send(409, {"error": "output not ready"})
                    mime, data = job.outputs[name]
                return self._send(200, data, mime)
            self._send(404, {"error": "not found"})
        except Exception as e:      # noqa: BLE001
            self._send(500, {"error": str(e)})

    def do_POST(self):
        c = self.controller
        try:
            body = self._body()
            if self.path == "/api/register":
                return self._send(200, c.register(body))
            if self.path == "/api/jobs":
                if not hmac.compare_digest(self._bearer(), c.secret):
                    return self._send(401, {"error": "admin secret required"})
                jid = c.submit(body.get("kind"), body.get("params", {}))
                return self._send(200, {"job_id": jid})
            if self.path in ("/api/heartbeat", "/api/poll", "/api/result"):
                node = c.auth_node(body.get("node_id"), self._bearer())
                fn = {"/api/heartbeat": c.heartbeat, "/api/poll": c.poll,
                      "/api/result": c.result}[self.path]
                return self._send(200, fn(node, body))
            self._send(404, {"error": "not found"})
        except PermissionError as e:
            self._send(401, {"error": str(e)})
        except (ValueError, KeyError, TypeError) as e:
            self._send(400, {"error": str(e)})
        except Exception as e:      # noqa: BLE001
            self._send(500, {"error": str(e)})
