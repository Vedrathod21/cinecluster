import os
import tempfile
import unittest
from cinecluster import resources, protocol


def w(root, rel, text):
    p = os.path.join(root, rel)
    os.makedirs(os.path.dirname(p), exist_ok=True)
    with open(p, "w") as f:
        f.write(text)


class TestResources(unittest.TestCase):
    def test_fake_sysfs(self):
        with tempfile.TemporaryDirectory() as r:
            w(r, "proc/meminfo", "MemTotal: 8388608 kB\nMemAvailable: 4194304 kB\n")
            w(r, "proc/cpuinfo", "processor: 0\nmodel name\t: Test CPU 9000\n")
            w(r, "sys/class/thermal/thermal_zone0/temp", "41500\n")
            w(r, "sys/class/thermal/thermal_zone1/temp", "63000\n")
            w(r, "sys/class/power_supply/battery/capacity", "37\n")
            w(r, "sys/class/power_supply/battery/status", "Discharging\n")
            w(r, "sys/class/drm/card0/device/vendor", "0x13b5\n")
            self.assertEqual(resources.ram_mb(r), {"total": 8192, "available": 4096})
            self.assertEqual(resources.cpu_info(r)["model"], "Test CPU 9000")
            self.assertEqual(resources.temperature_c(r), 63.0)
            self.assertEqual(resources.battery(r), {"pct": 37, "charging": False})
            self.assertIn("drm-vendor:0x13b5", resources.gpus(r))

    def test_missing_info_is_none_not_guess(self):
        with tempfile.TemporaryDirectory() as r:
            self.assertIsNone(resources.temperature_c(r))
            self.assertEqual(resources.battery(r), {"pct": None, "charging": None})
            self.assertEqual(resources.ram_mb(r), {"total": None, "available": None})

    def test_platform_detection(self):
        self.assertEqual(resources.detect_platform({"ANDROID_ROOT": "/system"}), "android-termux")
        self.assertEqual(resources.detect_platform({"PREFIX": "/data/data/com.termux/files/usr"}),
                         "android-termux")

    def test_describe_runs_on_this_host(self):
        d = resources.describe()
        self.assertGreaterEqual(d["cpu"]["cores"], 1)


class TestProtocol(unittest.TestCase):
    def test_proof_roundtrip(self):
        ts, p = protocol.make_proof("sec", "phone")
        self.assertTrue(protocol.verify_proof("sec", "phone", ts, p))

    def test_rejects_wrong_secret_name_and_tamper(self):
        ts, p = protocol.make_proof("sec", "phone")
        self.assertFalse(protocol.verify_proof("other", "phone", ts, p))
        self.assertFalse(protocol.verify_proof("sec", "laptop", ts, p))
        self.assertFalse(protocol.verify_proof("sec", "phone", ts, p[:-1] + "0"))
        self.assertFalse(protocol.verify_proof("sec", "phone", "x", p))

    def test_rejects_stale_timestamp(self):
        ts, p = protocol.make_proof("sec", "phone", ts=1000)
        self.assertFalse(protocol.verify_proof("sec", "phone", ts, p, now=1000 + 61))
        self.assertTrue(protocol.verify_proof("sec", "phone", ts, p, now=1000 + 59))
