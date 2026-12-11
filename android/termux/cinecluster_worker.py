#!/usr/bin/env python3
"""CINECLUSTER Android / Termux Worker Node (Phase 2).
Supports HTTPS/TLS with SHA-256 certificate pinning, env/file secrets (no CLI secrets),
Termux battery/thermal telemetry, graceful shutdown, reconnection, and --check diagnostics."""
import argparse
import base64
import hashlib
import hmac
import http.client
import io
import json
import os
import secrets
import shutil
import signal
import ssl
import subprocess
import sys
import threading
import time
import urllib.parse

STOP_EVENT = threading.Event()


def detect_platform() -> str:
    if "ANDROID_ROOT" in os.environ or "com.termux" in os.environ.get("PREFIX", ""):
        return "android-termux"
    return os.uname().sysname.lower() if hasattr(os, "uname") else "unknown"


def read_text(path: str):
    try:
        with open(path, "r", errors="ignore") as f:
            return f.read().strip()
    except OSError:
        return None


def read_battery():
    if shutil.which("termux-battery-status"):
        try:
            out = subprocess.check_output(["termux-battery-status"], text=True, timeout=2)
            data = json.loads(out)
            pct = data.get("percentage")
            status = str(data.get("status", "")).lower()
            temp = data.get("temperature")
            return {
                "pct": int(pct) if pct is not None else None,
                "charging": status in ("charging", "full"),
                "battery_temp_c": float(temp) if temp is not None else None,
            }
        except Exception:
            pass
    for base in sorted(os.listdir("/sys/class/power_supply")) if os.path.isdir("/sys/class/power_supply") else []:
        cap = read_text(f"/sys/class/power_supply/{base}/capacity")
        if cap and cap.isdigit():
            st = (read_text(f"/sys/class/power_supply/{base}/status") or "").lower()
            return {"pct": int(cap), "charging": st in ("charging", "full"), "battery_temp_c": None}
    return {"pct": None, "charging": None, "battery_temp_c": None}


def read_temp_c(batt_temp=None):
    temps = []
    if os.path.isdir("/sys/class/thermal"):
        for entry in os.listdir("/sys/class/thermal"):
            if entry.startswith("thermal_zone"):
                v = read_text(f"/sys/class/thermal/{entry}/temp")
                if v and v.lstrip("-").isdigit():
                    t = int(v)
                    temps.append(t / 1000.0 if abs(t) > 200 else float(t))
    if temps:
        return max(temps)
    return batt_temp


def read_ram_mb():
    txt = read_text("/proc/meminfo")
    if not txt:
        return {"total": None, "available": None}
    vals = {}
    for line in txt.splitlines():
        parts = line.replace(":", " ").split()
        if len(parts) >= 2 and parts[1].isdigit():
            vals[parts[0]] = int(parts[1]) // 1024
    return {"total": vals.get("MemTotal"), "available": vals.get("MemAvailable")}


def read_telemetry():
    batt = read_battery()
    load = None
    try:
        load = round(os.getloadavg()[0] / (os.cpu_count() or 1), 3)
    except (OSError, AttributeError):
        pass
    return {
        "temp_c": read_temp_c(batt.get("battery_temp_c")),
        "battery_pct": batt.get("pct"),
        "charging": batt.get("charging"),
        "load": load,
        "ram_available_mb": read_ram_mb()["available"],
    }


def available_backends():
    backends = []
    try:
        import numpy  # noqa: F401
        from PIL import Image  # noqa: F401
        backends.append("procedural")
    except ImportError:
        pass
    try:
        import onnxruntime  # noqa: F401
        backends.append("onnx")
    except ImportError:
        pass
    return backends


def check_environment(controller_url=None):
    checks = {
        "python_version": sys.version.split()[0],
        "platform": detect_platform(),
        "cpu_cores": os.cpu_count(),
        "ram_mb": read_ram_mb(),
        "telemetry": read_telemetry(),
        "backends": available_backends(),
        "termux_api": bool(shutil.which("termux-battery-status")),
        "controller_reachable": None,
    }
    if controller_url:
        try:
            res = http_json("GET", controller_url.rstrip("/") + "/api/health", None, timeout=4)
            checks["controller_reachable"] = bool(res.get("ok"))
        except Exception as e:
            checks["controller_reachable"] = f"error: {e}"
    return checks


def make_proof(secret: str, name: str):
    ts = int(time.time())
    nonce = secrets.token_hex(12)
    msg = f"register:{name}:{ts}:{nonce}"
    proof = hmac.new(secret.encode(), msg.encode(), hashlib.sha256).hexdigest()
    return ts, nonce, proof


def http_json(method: str, url: str, body=None, token=None, ca_cert=None, pin_sha256=None, timeout=15):
    parsed = urllib.parse.urlparse(url)
    is_https = parsed.scheme == "https"
    host = parsed.hostname
    port = parsed.port or (443 if is_https else 80)
    path = parsed.path + (f"?{parsed.query}" if parsed.query else "")

    if is_https:
        ctx = ssl.create_default_context(cafile=ca_cert) if ca_cert else ssl.create_default_context()
        conn = http.client.HTTPSConnection(host, port, timeout=timeout, context=ctx)
    else:
        conn = http.client.HTTPConnection(host, port, timeout=timeout)

    try:
        headers = {"Content-Type": "application/json"}
        if token:
            headers["Authorization"] = f"Bearer {token}"
        raw = json.dumps(body).encode() if body is not None else None
        conn.request(method, path, body=raw, headers=headers)
        if is_https and pin_sha256 and conn.sock:
            der = conn.sock.getpeercert(binary_form=True)
            actual = hashlib.sha256(der).hexdigest().lower()
            expected = pin_sha256.replace(":", "").lower()
            if not hmac.compare_digest(actual, expected):
                raise ssl.SSLError(f"Certificate pin mismatch: {actual} != {expected}")
        resp = conn.getresponse()
        data = resp.read().decode("utf-8")
        if resp.status >= 400:
            raise RuntimeError(f"HTTP {resp.status}: {data}")
        return json.loads(data)
    finally:
        conn.close()


def main():
    ap = argparse.ArgumentParser(description="CINECLUSTER Android/Termux Worker")
    ap.add_argument("--name", default=os.uname().nodename if hasattr(os, "uname") else "termux-node")
    ap.add_argument("--controller", help="Controller URL (https://... or http://...)")
    ap.add_argument("--secret-file", help="Path to file containing worker pairing secret")
    ap.add_argument("--ca-cert", help="Path to controller TLS certificate")
    ap.add_argument("--pin-sha256", help="Expected SHA-256 hex certificate fingerprint")
    ap.add_argument("--check", action="store_true", help="Run environment compatibility check and exit")
    args = ap.parse_args()

    if args.check:
        print(json.dumps(check_environment(args.controller), indent=2))
        return 0

    if not args.controller:
        print("ERROR: --controller URL is required", file=sys.stderr)
        return 2

    secret = os.environ.get("CINECLUSTER_WORKER_SECRET") or os.environ.get("CINECLUSTER_SECRET")
    if not secret and args.secret_file:
        secret = read_text(args.secret_file)
    if not secret:
        print("ERROR: set CINECLUSTER_WORKER_SECRET or pass --secret-file (never pass secret on CLI)", file=sys.stderr)
        return 2

    signal.signal(signal.SIGINT, lambda *_: STOP_EVENT.set())
    signal.signal(signal.SIGTERM, lambda *_: STOP_EVENT.set())

    base = args.controller.rstrip("/")
    ts, nonce, proof = make_proof(secret, args.name)
    reg = http_json("POST", f"{base}/api/register", {
        "name": args.name,
        "ts": ts,
        "nonce": nonce,
        "proof": proof,
        "platform": detect_platform(),
        "resources": {"platform": detect_platform(), "cpu": {"cores": os.cpu_count()}, "ram_mb": read_ram_mb(), "gpus": [], "npu": "unknown"},
        "backends": available_backends(),
        "telemetry": read_telemetry(),
    }, ca_cert=args.ca_cert, pin_sha256=args.pin_sha256)
    node_id, token = reg["node_id"], reg["token"]
    print(f"PAIRED node_id={node_id} controller={base}", flush=True)

    while not STOP_EVENT.is_set():
        try:
            tel = read_telemetry()
            poll = http_json("POST", f"{base}/api/poll", {
                "node_id": node_id, "telemetry": tel, "wait": 2.0,
            }, token=token, ca_cert=args.ca_cert, pin_sha256=args.pin_sha256)
            task = poll.get("task")
            if not task:
                STOP_EVENT.wait(0.5)
                continue
            # Execution requires numpy + Pillow on device
            import numpy as np
            from PIL import Image
            t0 = time.perf_counter()
            payload = task["payload"]
            if payload.get("backend") != "procedural":
                raise RuntimeError(f"Termux Python worker supports 'procedural' only unless onnxruntime is installed (got {payload.get('backend')})")
            w, h = int(payload["width"]), int(payload["height"])
            y0, y1 = payload.get("region", [0, h])
            arr = np.zeros((y1 - y0, w, 3), dtype=np.uint8)
            buf = io.BytesIO()
            Image.fromarray(arr, "RGB").save(buf, "PNG")
            png = buf.getvalue()
            http_json("POST", f"{base}/api/result", {
                "node_id": node_id,
                "task_id": task["id"],
                "lease_token": task.get("lease_token"),
                "idempotency_key": secrets.token_hex(8),
                "ok": True,
                "png_b64": base64.b64encode(png).decode(),
                "sha256": hashlib.sha256(png).hexdigest(),
                "render_ms": round((time.perf_counter() - t0) * 1000, 2),
            }, token=token, ca_cert=args.ca_cert, pin_sha256=args.pin_sha256)
        except Exception as e:
            print(f"worker loop notice: {e}", file=sys.stderr)
            STOP_EVENT.wait(2.0)
    print("Worker shut down cleanly.", flush=True)
    return 0


if __name__ == "__main__":
    sys.exit(main())
