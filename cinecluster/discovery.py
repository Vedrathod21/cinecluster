"""UDP discovery: a worker sends a probe (broadcast on a LAN, or a given
address); the controller answers with its HTTP port. Discovery is only a
locator - trust is established by the HMAC pairing in /api/register."""
import json
import socket
import threading
import time

from .protocol import DEFAULT_DISCOVERY_PORT, MAGIC, PROTOCOL_VERSION


class DiscoveryResponder(threading.Thread):
    def __init__(self, host, port, http_port, name):
        super().__init__(daemon=True)
        self.sock = socket.socket(socket.AF_INET, socket.SOCK_DGRAM)
        self.sock.setsockopt(socket.SOL_SOCKET, socket.SO_REUSEADDR, 1)
        self.sock.bind((host, port))
        self.sock.settimeout(0.2)
        self.port = self.sock.getsockname()[1]
        self.http_port, self.name = http_port, name
        self._stop = threading.Event()

    def run(self):
        reply = json.dumps({"magic": MAGIC, "type": "announce", "version": PROTOCOL_VERSION,
                            "http_port": self.http_port, "name": self.name}).encode()
        while not self._stop.is_set():
            try:
                data, addr = self.sock.recvfrom(1024)
            except socket.timeout:
                continue
            except OSError:
                break
            try:
                msg = json.loads(data.decode())
                if msg.get("magic") == MAGIC and msg.get("type") == "probe":
                    self.sock.sendto(reply, addr)
            except (ValueError, UnicodeDecodeError, AttributeError):
                continue  # ignore garbage

    def stop(self):
        self._stop.set()
        try:
            self.sock.close()
        except OSError:
            pass


def discover(addr="255.255.255.255", port=DEFAULT_DISCOVERY_PORT, timeout=2.0, retries=3):
    """Return a list of {'url','name'} for controllers that answered."""
    s = socket.socket(socket.AF_INET, socket.SOCK_DGRAM)
    s.setsockopt(socket.SOL_SOCKET, socket.SO_BROADCAST, 1)
    probe = json.dumps({"magic": MAGIC, "type": "probe"}).encode()
    found, seen = [], set()
    try:
        for _ in range(retries):
            s.sendto(probe, (addr, port))
            end = time.time() + timeout / retries
            while time.time() < end:
                s.settimeout(max(0.05, end - time.time()))
                try:
                    data, (ip, _) = s.recvfrom(2048)
                    msg = json.loads(data.decode())
                except (socket.timeout, ValueError, UnicodeDecodeError):
                    continue
                if msg.get("magic") == MAGIC and msg.get("type") == "announce":
                    url = f"http://{ip}:{int(msg['http_port'])}"
                    if url not in seen:
                        seen.add(url)
                        found.append({"url": url, "name": msg.get("name", "")})
            if found:
                break
    finally:
        s.close()
    return found
