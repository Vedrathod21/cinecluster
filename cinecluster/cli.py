import argparse
import json
import sys
import time
import urllib.request

from .protocol import DEFAULT_DISCOVERY_PORT


def main(argv=None):
    ap = argparse.ArgumentParser(prog="cinecluster")
    sub = ap.add_subparsers(dest="cmd", required=True)
    c = sub.add_parser("controller")
    c.add_argument("--host", default="0.0.0.0")
    c.add_argument("--port", type=int, default=8765)
    c.add_argument("--discovery-port", type=int, default=DEFAULT_DISCOVERY_PORT)
    c.add_argument("--secret", required=True)
    c.add_argument("--out-dir", default="cc_output")
    c.add_argument("--lease", type=float, default=30.0)
    w = sub.add_parser("worker")
    w.add_argument("--name", required=True)
    w.add_argument("--secret", required=True)
    w.add_argument("--controller", help="http://host:port (omit to use UDP discovery)")
    w.add_argument("--discovery-addr", default="255.255.255.255")
    w.add_argument("--discovery-port", type=int, default=DEFAULT_DISCOVERY_PORT)
    w.add_argument("--speed-penalty", type=float, default=0.0,
                   help="seconds added per task to emulate a slower device")
    s = sub.add_parser("submit")
    s.add_argument("--controller", required=True)
    s.add_argument("--secret", required=True)
    s.add_argument("--kind", choices=["image", "video"], default="image")
    s.add_argument("--width", type=int, default=640)
    s.add_argument("--height", type=int, default=360)
    s.add_argument("--n", type=int, default=8, help="tiles (image) or frames (video)")
    s.add_argument("--seed", type=int, default=1)
    s.add_argument("--out", help="save finished output here")
    a = ap.parse_args(argv)

    if a.cmd == "controller":
        from .controller import Controller
        ctl = Controller(a.host, a.port, a.discovery_port, a.secret, lease_s=a.lease,
                         out_dir=a.out_dir).start()
        print(f"READY url=http://{a.host}:{ctl.port} discovery_port={ctl.discovery_port}", flush=True)
        try:
            while True:
                time.sleep(3600)
        except KeyboardInterrupt:
            ctl.stop()
    elif a.cmd == "worker":
        from .worker import Worker
        wk = Worker(a.name, a.secret, a.controller, a.discovery_addr, a.discovery_port,
                    speed_penalty_s=a.speed_penalty).start()
        try:
            while wk.thread.is_alive():
                time.sleep(1)
        except KeyboardInterrupt:
            wk.stop()
    else:
        key = "tiles" if a.kind == "image" else "frames"
        body = json.dumps({"kind": a.kind, "params": {"width": a.width, "height": a.height,
                                                      "seed": a.seed, key: a.n}}).encode()
        req = urllib.request.Request(a.controller + "/api/jobs", body, {
            "Authorization": "Bearer " + a.secret, "Content-Type": "application/json"})
        jid = json.loads(urllib.request.urlopen(req).read())["job_id"]
        print("job", jid)
        while True:
            j = json.loads(urllib.request.urlopen(f"{a.controller}/api/jobs/{jid}").read())
            print(f"  {j['done']}/{j['total']} {j['status']}")
            if j["status"] in ("done", "failed"):
                break
            time.sleep(0.5)
        if j["status"] == "done" and a.out:
            data = urllib.request.urlopen(f"{a.controller}/api/jobs/{jid}/output").read()
            open(a.out, "wb").write(data)
            print("saved", a.out)
        return 0 if j["status"] == "done" else 1


if __name__ == "__main__":
    sys.exit(main())
