"""Render backends. A backend is any object with .name and
.render(payload) -> uint8 array (rows, width, 3).

`procedural` is a deterministic NON-AI generator (domain-warped fBM in the
Cloud Dynasty palette). It stands in for a diffusion model so the distributed
runtime can be verified bit-for-bit without model weights. Real model backends
(ONNX Runtime, PyTorch) plug in through register_backend()."""
import numpy as np

_MASK = np.uint64(0xFFFFFFFF)

PALETTE = [  # position, RGB  (Cloud Dynasty tokens)
    (0.00, (0x03, 0x05, 0x09)),   # Infinite Black
    (0.30, (0x08, 0x0F, 0x1D)),   # Midnight Navy
    (0.55, (0x31, 0x5D, 0x91)),   # Cosmic Blue
    (0.75, (0x65, 0x50, 0xA0)),   # Nebula Violet
    (0.90, (0xAA, 0xB7, 0xC8)),   # Royal Platinum
    (1.00, (0xC8, 0xA9, 0x6B)),   # Dynasty Gold
]


def _hash(ix, iy, seed):
    """Integer lattice hash -> float64 in [0,1). Pure integer ops: bit-exact."""
    with np.errstate(over="ignore"):
        x = (ix & 0xFFFFFFFF).astype(np.uint64)
        y = (iy & 0xFFFFFFFF).astype(np.uint64)
        h = (x * np.uint64(0x9E3779B1) + y * np.uint64(0x85EBCA77)
             + np.uint64(seed & 0xFFFFFFFF) * np.uint64(0xC2B2AE3D)) & _MASK
        h ^= h >> np.uint64(15)
        h = (h * np.uint64(0x2C1B3C6D)) & _MASK
        h ^= h >> np.uint64(12)
        h = (h * np.uint64(0x297A2D39)) & _MASK
        h ^= h >> np.uint64(15)
    return (h & np.uint64(0xFFFFFF)).astype(np.float64) / 16777216.0


def _vnoise(px, py, seed):
    ix = np.floor(px)
    iy = np.floor(py)
    fx, fy = px - ix, py - iy
    ix, iy = ix.astype(np.int64), iy.astype(np.int64)
    u = fx * fx * (3.0 - 2.0 * fx)
    v = fy * fy * (3.0 - 2.0 * fy)
    a, b = _hash(ix, iy, seed), _hash(ix + 1, iy, seed)
    c, d = _hash(ix, iy + 1, seed), _hash(ix + 1, iy + 1, seed)
    top = a + (b - a) * u
    bot = c + (d - c) * u
    return top + (bot - top) * v


def _fbm(px, py, seed, octaves):
    total = np.zeros_like(px)
    amp, norm = 0.5, 0.0
    for o in range(octaves):
        total += amp * _vnoise(px + 17.31 * o, py + 9.77 * o, seed + 101 * o)
        norm += amp
        px, py, amp = px * 2.0, py * 2.0, amp * 0.5
    return total / norm


def _colorize(n):
    pos = [p for p, _ in PALETTE]
    out = np.empty(n.shape + (3,), dtype=np.float64)
    for ch in range(3):
        out[..., ch] = np.interp(n, pos, [c[ch] for _, c in PALETTE])
    return out


class ProceduralBackend:
    name = "procedural"

    def render(self, p):
        w, h = int(p["width"]), int(p["height"])
        y0, y1 = p.get("region", [0, h])
        seed, t = int(p.get("seed", 0)), float(p.get("t", 0.0))
        xs = np.arange(w, dtype=np.float64)
        ys = np.arange(y0, y1, dtype=np.float64)
        scale = 4.0 / h
        px = np.broadcast_to(xs[None, :] * scale, (y1 - y0, w)).copy()
        py = np.broadcast_to(ys[:, None] * scale, (y1 - y0, w)).copy()
        qx = _fbm(px + 0.9 * t, py, seed, 3)
        qy = _fbm(px + 5.2, py + 1.3 - 0.6 * t, seed + 7, 3)
        n = _fbm(px + 2.2 * qx, py + 2.2 * qy, seed + 13, 4)
        n = np.clip((n - 0.32) * 1.45, 0.0, 1.0)
        n = n * n * (3.0 - 2.0 * n)
        rgb = _colorize(n)
        # stationary stars: hash of absolute pixel coords (identical in every frame)
        ix = np.broadcast_to(np.arange(w, dtype=np.int64)[None, :], (y1 - y0, w))
        iy = np.broadcast_to(np.arange(y0, y1, dtype=np.int64)[:, None], (y1 - y0, w))
        star = _hash(ix, iy, seed + 999)
        rgb += np.where(star > 0.9985, (star - 0.9985) / 0.0015 * 200.0, 0.0)[..., None] \
            * (1.0 - n)[..., None]
        # vignette (arithmetic only)
        vx = (xs[None, :] / max(w - 1, 1) - 0.5)
        vy = (ys[:, None] / max(h - 1, 1) - 0.5)
        vig = 1.0 - 0.9 * (vx * vx + vy * vy)
        rgb *= vig[..., None]
        return np.rint(np.clip(rgb, 0, 255)).astype(np.uint8)


_REGISTRY = {"procedural": ProceduralBackend()}


def register_backend(backend):
    _REGISTRY[backend.name] = backend


def get_backend(name):
    if name not in _REGISTRY:
        raise KeyError(f"unknown backend '{name}'")
    return _REGISTRY[name]


def available():
    return sorted(_REGISTRY)
