"""Wire-protocol helpers: constants, HMAC pairing proofs, id generation."""
import hashlib
import hmac
import secrets
import time

PROTOCOL_VERSION = 1
DEFAULT_DISCOVERY_PORT = 48655
MAGIC = "CINECLUSTER/1"
PROOF_WINDOW_S = 60


def hmac_hex(key: str, msg: str) -> str:
    return hmac.new(key.encode(), msg.encode(), hashlib.sha256).hexdigest()


def make_proof(secret: str, name: str, ts: int | None = None):
    ts = int(time.time()) if ts is None else int(ts)
    return ts, hmac_hex(secret, f"register:{name}:{ts}")


def verify_proof(secret: str, name: str, ts, proof, now: float | None = None) -> bool:
    try:
        ts = int(ts)
    except (TypeError, ValueError):
        return False
    now = time.time() if now is None else now
    if abs(now - ts) > PROOF_WINDOW_S:
        return False
    expected = hmac_hex(secret, f"register:{name}:{ts}")
    return hmac.compare_digest(expected, str(proof))


def new_id(prefix: str) -> str:
    return f"{prefix}_{secrets.token_hex(4)}"
