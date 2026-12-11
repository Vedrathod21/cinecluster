# CINECLUSTER — Android / Termux Worker Guide

**Verification status in this release**:
- `cinecluster_worker.py --check`: **TESTED** on Linux Python 3.11.2 sandbox.
- Physical Android phone execution over Wi-Fi: **BLOCKED** (no physical Android hardware connected in sandbox).

## Termux Installation (on Android)
```bash
pkg update && pkg upgrade -y
pkg install -y python python-numpy termux-api openssl
pip install pillow
```

## Diagnostics
```bash
bash android/termux/check_env.sh https://LAPTOP_IP:3443
```

## Starting the Worker (Secrets via Environment, Never CLI Args)
```bash
export CINECLUSTER_CONTROLLER="https://LAPTOP_IP:3443"
export CINECLUSTER_WORKER_SECRET="your-cluster-secret"
export CINECLUSTER_CA_CERT="$HOME/server.crt"
export CINECLUSTER_CERT_PIN="<sha256-fingerprint-from-controller>"
export CINECLUSTER_NAME="pixel-phone"
bash android/termux/start_worker.sh
```
