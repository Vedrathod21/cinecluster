# Troubleshooting Guide

- **`401 authentication required` on dashboard or API**: Sign in via the dashboard gate (or pass `Authorization: Bearer <session-token>`). If `CINECLUSTER_SECRET` is unset and no admin passcode has been claimed yet, complete First-Run Admin Setup.
- **`Model 'sd-turbo-onnx' weights not installed`**: Large diffusion weights are not bundled. See `docs/MODEL_INSTALLATION.md`. Use `cine-neural-v1` (bundled ONNX model) or `procedural` for local inference.
- **`429 rate limit exceeded`**: Per-IP sliding window limit (`240 req/min` default) triggered. Wait 60s or tune `rateLimitMax`.
- **`TLS certificate pin mismatch`**: Ensure `--pin-sha256` / `CINECLUSTER_CERT_PIN` matches the SHA-256 fingerprint of `data/tls/server.crt`.
- **Node stuck `throttled`**: Check reported `temp_c` (`>= 75°C`) or `battery_pct` (`< 15%` while unplugged).
- **MP4 unavailable on video job**: `ffmpeg` binary must be on `PATH`. GIF output is always produced in pure JS (`gifenc`).
