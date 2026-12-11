# Deployment Guide

## 1. Local Preview / Managed Runtime (Port 3000)
```bash
npm install
npm run build
npm run dev
```
If `CINECLUSTER_SECRET` is not set in the environment, open `http://localhost:3000` and use the **First-Run Admin Setup** form to claim an administrator passcode (stored `scrypt`-hashed in SQLite).

## 2. Standalone Secure LAN Deployment (With TLS)
```bash
export CINECLUSTER_SECRET="replace-with-strong-passcode"
export CINECLUSTER_TLS_PORT=3443
export CINECLUSTER_EXPOSE=1
npm start
```
- Standalone CLI defaults to `127.0.0.1` unless `--expose` or `CINECLUSTER_EXPOSE=1` is specified.
- TLS certificate and private key are generated in `data/tls/` (`0600` key permissions). Copy `data/tls/server.crt` and its SHA-256 fingerprint to worker devices for certificate pinning.

## 3. Connecting Android / Termux Workers
See `android/termux/README_TERMUX.md` for Termux packages, `--check` diagnostics, and `start_worker.sh`.
