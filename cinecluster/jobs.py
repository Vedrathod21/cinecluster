"""Job splitting (task-level distribution) and output assembly."""
import io
import shutil
import subprocess
import tempfile
import os

from PIL import Image

LIMITS = {"max_side": 2048, "max_tiles": 64, "max_frames": 300}


def validate(kind, params):
    from .backends import available
    p = dict(params)
    if kind not in ("image", "video"):
        raise ValueError("kind must be 'image' or 'video'")
    p["width"], p["height"] = int(p.get("width", 640)), int(p.get("height", 360))
    if not (16 <= p["width"] <= LIMITS["max_side"] and 16 <= p["height"] <= LIMITS["max_side"]):
        raise ValueError("width/height must be 16..%d" % LIMITS["max_side"])
    p["seed"] = int(p.get("seed", 1))
    p["backend"] = p.get("backend", "procedural")
    if p["backend"] not in available():
        raise ValueError(f"unknown backend {p['backend']}")
    if kind == "image":
        p["tiles"] = int(p.get("tiles", 8))
        if not 1 <= p["tiles"] <= min(LIMITS["max_tiles"], p["height"]):
            raise ValueError("tiles out of range")
    else:
        p["frames"] = int(p.get("frames", 24))
        p["fps"] = int(p.get("fps", 12))
        if not 1 <= p["frames"] <= LIMITS["max_frames"] or not 1 <= p["fps"] <= 60:
            raise ValueError("frames/fps out of range")
    return p


def split_rows(height, n):
    base, extra = divmod(height, n)
    out, y = [], 0
    for i in range(n):
        step = base + (1 if i < extra else 0)
        out.append((y, y + step))
        y += step
    return out


def make_tasks(kind, p):
    """-> list of (payload, expected_shape(w,h), cost)"""
    w, h = p["width"], p["height"]
    tasks = []
    if kind == "image":
        for y0, y1 in split_rows(h, p["tiles"]):
            tasks.append(({"backend": p["backend"], "width": w, "height": h, "seed": p["seed"],
                           "t": 0.0, "region": [y0, y1]}, (w, y1 - y0), w * (y1 - y0)))
    else:
        n = p["frames"]
        for i in range(n):
            t = i / max(n - 1, 1)
            tasks.append(({"backend": p["backend"], "width": w, "height": h, "seed": p["seed"],
                           "t": t, "region": [0, h], "frame": i}, (w, h), w * h))
    return tasks


def stitch(bands, width, height):
    """bands: list of (y0, png_bytes) -> PNG bytes of the full image."""
    canvas = Image.new("RGB", (width, height))
    for y0, png in sorted(bands):
        canvas.paste(Image.open(io.BytesIO(png)).convert("RGB"), (0, y0))
    buf = io.BytesIO()
    canvas.save(buf, "PNG")
    return buf.getvalue()


def assemble_gif(frames_png, fps):
    imgs = [Image.open(io.BytesIO(b)).convert("RGB") for b in frames_png]
    buf = io.BytesIO()
    imgs[0].save(buf, "GIF", save_all=True, append_images=imgs[1:],
                 duration=int(1000 / fps), loop=0)
    return buf.getvalue()


def assemble_mp4(frames_png, fps):
    """H.264 MP4 via ffmpeg if present, else None."""
    if not shutil.which("ffmpeg"):
        return None
    with tempfile.TemporaryDirectory() as d:
        for i, b in enumerate(frames_png):
            with open(os.path.join(d, f"f{i:05d}.png"), "wb") as f:
                f.write(b)
        out = os.path.join(d, "out.mp4")
        r = subprocess.run(["ffmpeg", "-y", "-loglevel", "error", "-framerate", str(fps),
                            "-i", os.path.join(d, "f%05d.png"), "-c:v", "libx264",
                            "-pix_fmt", "yuv420p", out], capture_output=True, timeout=120)
        if r.returncode != 0 or not os.path.exists(out):
            return None
        with open(out, "rb") as f:
            return f.read()
