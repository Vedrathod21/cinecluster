"""End-to-end tests: real HTTP + UDP sockets on loopback, real worker threads."""
import io
import unittest

import numpy as np
from PIL import Image

from cinecluster import backends
from cinecluster.controller import Controller
from cinecluster.discovery import discover
from cinecluster.worker import Worker
from tests.helpers import http, wait_for

SECRET = "test-secret"


class Base(unittest.TestCase):
    def setUp(self):
        self.workers = []
        self.ctl = Controller(discovery_port=0, secret=SECRET, lease_s=0.8, node_timeout_s=3,
                              max_attempts=3, thermal_limit_c=75).start()

    def tearDown(self):
        for w in self.workers:
            w.stop()
        self.ctl.stop()

    def worker(self, name, **kw):
        kw.setdefault("poll_wait", 0.3)
        w = Worker(name, SECRET, self.ctl.url, **kw).start()
        self.workers.append(w)
        return w

    def wait_job(self, jid, timeout=30):
        wait_for(lambda: self.ctl.jobs[jid].status != "running", timeout)
        return self.ctl.job_view(self.ctl.jobs[jid])


class TestDiscoveryAndPairing(Base):
    def test_discovery_finds_controller(self):
        found = discover("127.0.0.1", self.ctl.discovery_port, timeout=1.5)
        self.assertEqual(found[0]["url"], self.ctl.url.replace("localhost", "127.0.0.1"))

    def test_discovery_ignores_garbage(self):
        import socket
        s = socket.socket(socket.AF_INET, socket.SOCK_DGRAM)
        s.settimeout(0.5)
        s.sendto(b"\xff\xfenot json", ("127.0.0.1", self.ctl.discovery_port))
        s.sendto(b'{"magic":"WRONG","type":"probe"}', ("127.0.0.1", self.ctl.discovery_port))
        with self.assertRaises(socket.timeout):
            s.recvfrom(100)
        s.close()
        self.assertTrue(discover("127.0.0.1", self.ctl.discovery_port, timeout=1.5))  # still alive

    def test_worker_discovers_and_pairs(self):
        w = Worker("phone", SECRET, None, "127.0.0.1", self.ctl.discovery_port, poll_wait=0.3).start()
        self.workers.append(w)
        self.assertTrue(wait_for(lambda: len(self.ctl.nodes) == 1))
        n = next(iter(self.ctl.nodes.values()))
        self.assertEqual(n.name, "phone")
        self.assertIn("procedural", n.backends)
        self.assertIsNotNone(n.bench_ms)

    def test_wrong_secret_rejected(self):
        w = Worker("evil", "wrong", self.ctl.url, poll_wait=0.2).start()
        self.workers.append(w)
        w.join(3)
        self.assertEqual(len(self.ctl.nodes), 0)
        self.assertIsNotNone(w.error)

    def test_endpoints_require_auth(self):
        code, _ = http("POST", self.ctl.url + "/api/poll", {"node_id": "x"}, token="bad")
        self.assertEqual(code, 401)
        code, _ = http("POST", self.ctl.url + "/api/jobs", {"kind": "image"}, token="bad")
        self.assertEqual(code, 401)
        code, _ = http("POST", self.ctl.url + "/api/jobs", {"kind": "image"})
        self.assertEqual(code, 401)

    def test_bad_job_params_rejected(self):
        for kind, params in (("image", {"width": 99999}), ("image", {"tiles": 0}),
                             ("video", {"frames": 10 ** 6}), ("nope", {}),
                             ("image", {"backend": "ghost"})):
            code, _ = http("POST", self.ctl.url + "/api/jobs", {"kind": kind, "params": params},
                           token=SECRET)
            self.assertEqual(code, 400, (kind, params))

    def test_dashboard_served(self):
        code, raw = http("GET", self.ctl.url + "/")
        self.assertEqual(code, 200)
        self.assertIn(b"CINECLUSTER", raw)
        self.assertIn(b"#C8A96B", raw)


class TestDistribution(Base):
    def test_two_workers_image_job_equals_single_node_render(self):
        self.worker("a", speed_penalty_s=0.08)
        self.worker("b", speed_penalty_s=0.08)
        wait_for(lambda: len(self.ctl.nodes) == 2)
        code, r = http("POST", self.ctl.url + "/api/jobs", {"kind": "image", "params": {
            "width": 192, "height": 108, "seed": 3, "tiles": 9}}, token=SECRET)
        self.assertEqual(code, 200)
        v = self.wait_job(r["job_id"])
        self.assertEqual(v["status"], "done")
        self.assertEqual(sum(v["per_node"].values()), 9)
        self.assertEqual(set(v["per_node"]), {"a", "b"}, "both nodes must contribute")
        code, png = http("GET", f"{self.ctl.url}/api/jobs/{r['job_id']}/output")
        got = np.array(Image.open(io.BytesIO(png)).convert("RGB"))
        ref = backends.get_backend("procedural").render({"width": 192, "height": 108, "seed": 3})
        self.assertTrue(np.array_equal(got, ref), "distributed result must equal local render")

    def test_video_job_assembles_gif_and_frames_vary(self):
        self.worker("a")
        self.worker("b")
        jid = self.ctl.submit("video", {"width": 96, "height": 54, "frames": 6, "fps": 6})
        v = self.wait_job(jid)
        self.assertEqual(v["status"], "done")
        mime, gif = self.ctl.jobs[jid].outputs["gif"]
        im = Image.open(io.BytesIO(gif))
        self.assertEqual(im.n_frames, 6)
        first = np.array(im.convert("RGB"))
        im.seek(5)
        self.assertGreater(np.abs(first.astype(int) - np.array(im.convert("RGB")).astype(int)).mean(), 0.2)

    def test_mp4_when_ffmpeg_available(self):
        import shutil
        if not shutil.which("ffmpeg"):
            self.skipTest("ffmpeg not installed")
        self.worker("a")
        jid = self.ctl.submit("video", {"width": 96, "height": 54, "frames": 6, "fps": 6})
        self.wait_job(jid)
        mime, mp4 = self.ctl.jobs[jid].outputs["mp4"]
        self.assertEqual(mp4[4:8], b"ftyp")

    def test_metrics(self):
        self.worker("a")
        jid = self.ctl.submit("video", {"width": 64, "height": 36, "frames": 4})
        self.wait_job(jid)
        m = self.ctl.status()["metrics"]
        self.assertEqual(m["successful_tasks"], 4)
        self.assertEqual(m["generated_frames"], 4)
        self.assertEqual(m["connected_devices"], 1)
        self.assertGreater(m["compute_hours_reported"], 0)


class TestResilience(Base):
    def test_dead_worker_task_is_requeued_and_job_completes(self):
        self.worker("doomed", fault_mode="drop_result")
        wait_for(lambda: len(self.ctl.nodes) == 1)
        jid = self.ctl.submit("image", {"width": 96, "height": 64, "tiles": 4})
        wait_for(lambda: any(t.status == "leased" for t in self.ctl.tasks.values()))
        self.worker("healthy")
        v = self.wait_job(jid)
        self.assertEqual(v["status"], "done")
        self.assertGreaterEqual(v["requeued_attempts"], 1)
        self.assertGreaterEqual(self.ctl.requeues, 1)
        self.assertEqual(v["per_node"], {"healthy": 4})

    def test_hot_node_is_not_given_work(self):
        hot = self.worker("hot", telemetry_fn=lambda: {"temp_c": 90.0, "battery_pct": 80, "charging": True})
        self.worker("cool", telemetry_fn=lambda: {"temp_c": 40.0, "battery_pct": 80, "charging": True})
        wait_for(lambda: len(self.ctl.nodes) == 2)
        jid = self.ctl.submit("image", {"width": 96, "height": 64, "tiles": 6})
        v = self.wait_job(jid)
        self.assertEqual(v["status"], "done")
        self.assertEqual(v["per_node"], {"cool": 6})
        states = {n["name"]: n["state"] for n in self.ctl.status()["nodes"]}
        self.assertEqual(states["hot"], "throttled")

    def test_controller_side_gate_even_if_worker_ignores_temp(self):
        # worker-side guard disabled (limit 999) -> controller must still refuse
        self.worker("naive", thermal_limit_c=999, telemetry_fn=lambda: {"temp_c": 95.0})
        wait_for(lambda: len(self.ctl.nodes) == 1)
        jid = self.ctl.submit("image", {"width": 64, "height": 32, "tiles": 2})
        import time
        time.sleep(1.2)
        self.assertEqual(self.ctl.jobs[jid].status, "running")
        self.assertEqual(self.ctl.metrics()["successful_tasks"], 0)

    def test_low_battery_not_charging_is_gated(self):
        self.worker("low", telemetry_fn=lambda: {"temp_c": 30.0, "battery_pct": 5, "charging": False})
        wait_for(lambda: len(self.ctl.nodes) == 1)
        self.ctl.submit("image", {"width": 64, "height": 32, "tiles": 2})
        import time
        time.sleep(1.0)
        self.assertEqual(self.ctl.metrics()["successful_tasks"], 0)

    def test_persistent_failure_fails_job_after_max_attempts(self):
        class Boom:
            name = "boom"

            def render(self, p):
                raise RuntimeError("kaboom")
        backends.register_backend(Boom())
        self.addCleanup(lambda: backends._REGISTRY.pop("boom", None))
        self.worker("a")
        wait_for(lambda: len(self.ctl.nodes) == 1)
        jid = self.ctl.submit("image", {"width": 64, "height": 32, "tiles": 1, "backend": "boom"})
        v = self.wait_job(jid, 20)
        self.assertEqual(v["status"], "failed")
        self.assertEqual(self.ctl.metrics()["failed_tasks"], 1)

    def test_corrupt_result_rejected_and_requeued(self):
        # no real worker: drive the controller API directly as a rogue/buggy node
        from cinecluster.protocol import make_proof
        ts, proof = make_proof(SECRET, "rogue")
        reg = self.ctl.register({"name": "rogue", "ts": ts, "proof": proof, "backends": ["procedural"]})
        node = self.ctl.auth_node(reg["node_id"], reg["token"])
        self.ctl.submit("image", {"width": 64, "height": 32, "tiles": 1})
        task = self.ctl.poll(node, {"wait": 0})["task"]
        self.assertIsNotNone(task)
        t = self.ctl.tasks[task["id"]]
        for bad in ({"png_b64": "AAAA", "sha256": "0"},                      # hash mismatch
                    {"png_b64": "", "sha256": __import__("hashlib").sha256(b"").hexdigest()}):  # not an image
            res = self.ctl.result(node, {"task_id": t.id, "ok": True, **bad})
            self.assertFalse(res["accepted"])
            self.assertNotEqual(t.status, "done")
            self.assertIn("invalid result", t.error)
            if t.status == "queued":
                task = self.ctl.poll(node, {"wait": 0})["task"]
        # wrong-size but otherwise valid PNG is also rejected
        import base64, hashlib, io
        from PIL import Image
        buf = io.BytesIO(); Image.new("RGB", (10, 10)).save(buf, "PNG"); png = buf.getvalue()
        if t.status == "queued":
            self.ctl.poll(node, {"wait": 0})
        if t.status == "leased":
            res = self.ctl.result(node, {"task_id": t.id, "ok": True,
                                         "png_b64": base64.b64encode(png).decode(),
                                         "sha256": hashlib.sha256(png).hexdigest()})
            self.assertFalse(res["accepted"])
            self.assertIn("size", t.error)

    def test_duplicate_result_ignored(self):
        self.worker("a")
        jid = self.ctl.submit("image", {"width": 64, "height": 32, "tiles": 1})
        self.wait_job(jid)
        node = next(iter(self.ctl.nodes.values()))
        t = next(iter(self.ctl.tasks.values()))
        r = self.ctl.result(node, {"task_id": t.id, "ok": True, "png_b64": "", "sha256": ""})
        self.assertFalse(r["accepted"])
        self.assertEqual(node.completed, 1)

    def test_worker_repairs_after_controller_forgets_token(self):
        w = self.worker("a")
        wait_for(lambda: len(self.ctl.nodes) == 1)
        old = w.token
        next(iter(self.ctl.nodes.values())).token = "rotated"
        jid = self.ctl.submit("image", {"width": 64, "height": 32, "tiles": 2})
        v = self.wait_job(jid)
        self.assertEqual(v["status"], "done")
        self.assertNotEqual(w.token, old)
        self.assertEqual(len(self.ctl.nodes), 1, "re-pair must reuse the node record")


if __name__ == "__main__":
    unittest.main()
