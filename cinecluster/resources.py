"""Best-effort hardware / telemetry detection (Linux, Android-Termux).
Every probe returns None when the information is unavailable - never a guess.
`root` is injectable so tests can use a fake sysfs/procfs tree."""
import glob
import os
import shutil
import subprocess


def _read(path):
    try:
        with open(path, "r", errors="ignore") as f:
            return f.read().strip()
    except OSError:
        return None


def detect_platform(env=None) -> str:
    env = os.environ if env is None else env
    if "ANDROID_ROOT" in env or "com.termux" in env.get("PREFIX", ""):
        return "android-termux"
    return os.uname().sysname.lower() if hasattr(os, "uname") else "unknown"


def cpu_info(root="/"):
    txt = _read(os.path.join(root, "proc/cpuinfo")) or ""
    model = None
    for line in txt.splitlines():
        if line.lower().startswith(("model name", "hardware")):
            model = line.split(":", 1)[1].strip()
            break
    return {"cores": os.cpu_count(), "model": model}


def ram_mb(root="/"):
    txt = _read(os.path.join(root, "proc/meminfo"))
    if not txt:
        return {"total": None, "available": None}
    vals = {}
    for line in txt.splitlines():
        parts = line.replace(":", " ").split()
        if len(parts) >= 2 and parts[1].isdigit():
            vals[parts[0]] = int(parts[1]) // 1024
    return {"total": vals.get("MemTotal"), "available": vals.get("MemAvailable")}


def gpus(root="/"):
    """Names of detected GPUs. Detection only - says nothing about usability."""
    found = []
    if shutil.which("nvidia-smi"):
        try:
            out = subprocess.run(
                ["nvidia-smi", "--query-gpu=name", "--format=csv,noheader"],
                capture_output=True, text=True, timeout=3).stdout
            found += [l.strip() for l in out.splitlines() if l.strip()]
        except (OSError, subprocess.SubprocessError):
            pass
    for dev in glob.glob(os.path.join(root, "sys/class/drm/card*/device/vendor")):
        v = _read(dev)
        if v:
            found.append(f"drm-vendor:{v}")
    return found


def temperature_c(root="/"):
    """Hottest thermal zone in deg C, or None."""
    temps = []
    for p in glob.glob(os.path.join(root, "sys/class/thermal/thermal_zone*/temp")):
        v = _read(p)
        if v and v.lstrip("-").isdigit():
            t = int(v)
            temps.append(t / 1000.0 if abs(t) > 200 else float(t))
    return max(temps) if temps else None


def battery(root="/"):
    for base in glob.glob(os.path.join(root, "sys/class/power_supply/*")):
        cap = _read(os.path.join(base, "capacity"))
        if cap and cap.isdigit():
            status = (_read(os.path.join(base, "status")) or "").lower()
            return {"pct": int(cap), "charging": status in ("charging", "full")}
    return {"pct": None, "charging": None}


def describe(root="/"):
    return {"platform": detect_platform(), "cpu": cpu_info(root), "ram_mb": ram_mb(root),
            "gpus": gpus(root), "npu": "unknown"}


def telemetry(root="/"):
    b = battery(root)
    load = None
    try:
        load = round(os.getloadavg()[0] / (os.cpu_count() or 1), 3)
    except (OSError, AttributeError):
        pass
    return {"temp_c": temperature_c(root), "battery_pct": b["pct"],
            "charging": b["charging"], "load": load,
            "ram_available_mb": ram_mb(root)["available"]}
