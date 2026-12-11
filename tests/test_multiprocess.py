"""Separate OS processes (controller + 2 workers) talking over real sockets via the CLI."""
import json
import os
import subprocess
import sys
import tempfile
import unittest

from tests.helpers import http, wait_for

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))


class TestMultiProcess(unittest.TestCase):
    def test_cli_processes_end_to_end(self):
        procs = []
        try:
            with tempfile.TemporaryDirectory() as out:
                ctl = subprocess.Popen([sys.executable, "-m", "cinecluster", "controller",
                                        "--host", "127.0.0.1", "--port", "0", "--discovery-port", "0",
                                        "--secret", "s3", "--out-dir", out],
                                       cwd=ROOT, stdout=subprocess.PIPE, text=True)
                procs.append(ctl)
                line = ctl.stdout.readline()
                self.assertTrue(line.startswith("READY"), line)
                kv = dict(p.split("=") for p in line.split()[1:])
                url, dport = kv["url"], kv["discovery_port"]
                for name in ("alpha", "beta"):
                    procs.append(subprocess.Popen(
                        [sys.executable, "-m", "cinecluster", "worker", "--name", name,
                         "--secret", "s3", "--discovery-addr", "127.0.0.1",
                         "--discovery-port", dport, "--speed-penalty", "0.1"], cwd=ROOT))
                self.assertTrue(wait_for(lambda: http("GET", url + "/api/status")[1]["metrics"]["connected_devices"] == 2, 20))
                png = os.path.join(out, "result.png")
                r = subprocess.run([sys.executable, "-m", "cinecluster", "submit", "--controller", url,
                                    "--secret", "s3", "--width", "160", "--height", "90", "--n", "8",
                                    "--out", png], cwd=ROOT, capture_output=True, text=True, timeout=60)
                self.assertEqual(r.returncode, 0, r.stdout + r.stderr)
                self.assertGreater(os.path.getsize(png), 500)
                st = http("GET", url + "/api/status")[1]
                self.assertEqual(st["jobs"][0]["status"], "done")
                self.assertEqual(len(st["jobs"][0]["per_node"]), 2)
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


if __name__ == "__main__":
    unittest.main()
