# CINECLUSTER — Phase 1 MVP · a Cloud Dynasty venture

Local-first, task-level distributed render runtime: one **controller** + N **worker nodes** that discover each other
over UDP, pair with an HMAC secret, pull tasks, and return results. The dashboard follows the Cloud Dynasty design
system (`branding/tokens.css`, `branding/logo.svg`).

## Honest status
| Item | Status |
|---|---|
| Discovery, pairing, scheduling, leases, requeue, thermal/battery gate, stitching, GIF/MP4, dashboard | **Built, tested (35 tests × 5 runs green), demoed** — on Linux, loopback, 1-core sandbox |
| Real phone + laptop over Wi-Fi | **NOT yet tested** — that is your Phase 1 acceptance test (see below) |
| Android worker | Same Python worker intended to run under Termux — **unverified**; no native Kotlin app built |
| AI image/video generation | **NOT implemented.** The shipped backend is `procedural` (deterministic, non-AI) so the *distribution* can be verified bit-for-bit. ONNX/PyTorch backends plug in via `register_backend()` |
| Model-parallel (split one model across devices) | **Not implemented** (task-level distribution only) |
| Energy / GPU / NPU use | **Not measured** |

## Run (needs Python ≥ 3.10, numpy, Pillow; ffmpeg optional)
```bash
pip install -r requirements.txt
./run_tests.sh                    # 35 tests, ~18 s
python3 demo/run_demo.py          # multi-process demo -> demo/output/
```

## Phase 1 on real hardware (laptop + Android phone, same Wi-Fi)
```bash
# laptop
python3 -m cinecluster controller --secret CHOOSE_A_SECRET            # prints READY url=... 
# phone (Termux — UNVERIFIED: pkg install python python-numpy; pip install pillow ; copy this folder)
python3 -m cinecluster worker --name my-phone --secret CHOOSE_A_SECRET --controller http://LAPTOP_IP:8765
#   or omit --controller to use UDP broadcast discovery (may be blocked by Wi-Fi client isolation)
# any browser: http://LAPTOP_IP:8765   (enter the secret, submit a job)
python3 -m cinecluster submit --controller http://LAPTOP_IP:8765 --secret CHOOSE_A_SECRET --n 8 --out out.png
```
Phase 1 passes when: phone appears in the dashboard, tasks run on it, the stitched image equals the laptop-only render
(`submit` then compare), and unplugging the phone mid-job still completes the job.

## Security notes (read before using beyond a trusted LAN)
Traffic is plain HTTP (no TLS); the pairing secret is HMAC-proven (never sent) but task data is not encrypted.
The controller binds `0.0.0.0` by default in the CLI. Do not expose it to the internet.

## Layout
`cinecluster/` runtime · `tests/` 35 tests · `demo/` demo + captured outputs · `branding/` tokens+logo · `docs/` figures + evidence
