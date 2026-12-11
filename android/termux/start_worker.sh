#!/usr/bin/env bash
set -euo pipefail

if [[ -z "${CINECLUSTER_CONTROLLER:-}" ]]; then
  echo "Usage: CINECLUSTER_CONTROLLER=https://LAPTOP_IP:3443 CINECLUSTER_WORKER_SECRET=... ./start_worker.sh"
  exit 1
fi

SCRIPT_DIR="$(cd "$(dirname "$0")" && pwd)"
ARGS=(--controller "$CINECLUSTER_CONTROLLER")
[[ -n "${CINECLUSTER_NAME:-}" ]] && ARGS+=(--name "$CINECLUSTER_NAME")
[[ -n "${CINECLUSTER_CA_CERT:-}" ]] && ARGS+=(--ca-cert "$CINECLUSTER_CA_CERT")
[[ -n "${CINECLUSTER_CERT_PIN:-}" ]] && ARGS+=(--pin-sha256 "$CINECLUSTER_CERT_PIN")

exec python3 "$SCRIPT_DIR/cinecluster_worker.py" "${ARGS[@]}"
