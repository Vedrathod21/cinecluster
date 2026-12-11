#!/usr/bin/env bash
set -euo pipefail

echo "=== CINECLUSTER Termux Environment Check ==="
command -v python3 >/dev/null || { echo "FAIL: python3 missing (pkg install python)"; exit 1; }
python3 - <<'PY'
import sys, json
print("Python:", sys.version.split()[0])
for mod in ("numpy", "PIL", "onnxruntime"):
    try:
        __import__(mod)
        print(f"  [OK] {mod}")
    except ImportError:
        print(f"  [MISSING] {mod}")
PY

SCRIPT_DIR="$(cd "$(dirname "$0")" && pwd)"
python3 "$SCRIPT_DIR/cinecluster_worker.py" --check ${1:+--controller "$1"}
