import dgram from "node:dgram";
import { DEFAULT_DISCOVERY_PORT, MAGIC, PROTOCOL_VERSION, VERSION } from "./protocol.ts";

export interface DiscoveryAnnouncement {
  magic: string;
  protocol: number;
  version: string;
  name: string;
  port: number;
  tls_port: number;
  tls_fingerprint: string | null;
}

export interface DiscoveredController extends DiscoveryAnnouncement {
  address: string;
  url: string;
}

export interface DiscoveryBeaconOptions {
  name: string;
  port: number;
  tlsPort?: number;
  tlsFingerprint?: string | null;
  discoveryPort?: number;
  bindAddress?: string;
}

const PROBE_PREFIX = `${MAGIC}:DISCOVER`;

export function buildAnnouncement(opts: DiscoveryBeaconOptions): DiscoveryAnnouncement {
  // Never include secrets, tokens, or session material in LAN discovery frames
  return {
    magic: MAGIC,
    protocol: PROTOCOL_VERSION,
    version: VERSION,
    name: opts.name.slice(0, 64),
    port: opts.port,
    tls_port: opts.tlsPort ?? 0,
    tls_fingerprint: opts.tlsFingerprint ?? null,
  };
}

export function parseAnnouncement(raw: string, remoteAddress: string): DiscoveredController | null {
  try {
    const parsed = JSON.parse(raw) as Partial<DiscoveryAnnouncement>;
    if (
      parsed.magic !== MAGIC ||
      parsed.protocol !== PROTOCOL_VERSION ||
      typeof parsed.name !== "string" ||
      typeof parsed.port !== "number" ||
      !Number.isInteger(parsed.port) ||
      parsed.port < 1 ||
      parsed.port > 65535
    ) {
      return null;
    }
    const tlsPort =
      typeof parsed.tls_port === "number" &&
      Number.isInteger(parsed.tls_port) &&
      parsed.tls_port > 0 &&
      parsed.tls_port <= 65535
        ? parsed.tls_port
        : 0;
    const url = tlsPort > 0 ? `https://${remoteAddress}:${tlsPort}` : `http://${remoteAddress}:${parsed.port}`;
    return {
      magic: MAGIC,
      protocol: PROTOCOL_VERSION,
      version: typeof parsed.version === "string" ? parsed.version : VERSION,
      name: parsed.name.slice(0, 64),
      port: parsed.port,
      tls_port: tlsPort,
      tls_fingerprint: typeof parsed.tls_fingerprint === "string" ? parsed.tls_fingerprint : null,
      address: remoteAddress,
      url,
    };
  } catch {
    return null;
  }
}

export class DiscoveryResponder {
  private readonly opts: DiscoveryBeaconOptions;
  private socket: dgram.Socket | null = null;
  boundPort = 0;

  constructor(opts: DiscoveryBeaconOptions) {
    this.opts = opts;
  }

  async start(): Promise<number> {
    if (this.socket) return this.boundPort;
    const sock = dgram.createSocket({ type: "udp4", reuseAddr: true });
    const payload = Buffer.from(JSON.stringify(buildAnnouncement(this.opts)), "utf8");

    sock.on("message", (msg, rinfo) => {
      const text = msg.toString("utf8").trim();
      if (text === PROBE_PREFIX) {
        sock.send(payload, rinfo.port, rinfo.address, () => {});
      }
    });

    await new Promise<void>((resolve, reject) => {
      sock.once("error", reject);
      sock.bind(this.opts.discoveryPort ?? DEFAULT_DISCOVERY_PORT, this.opts.bindAddress ?? "0.0.0.0", () => {
        sock.off("error", reject);
        resolve();
      });
    });
    sock.unref();
    this.socket = sock;
    this.boundPort = sock.address().port;
    return this.boundPort;
  }

  stop(): void {
    if (!this.socket) return;
    try {
      this.socket.close();
    } catch {
      // ignore if already closed
    }
    this.socket = null;
    this.boundPort = 0;
  }
}

export async function discoverControllers(opts: {
  discoveryPort?: number;
  targetAddress?: string;
  timeoutMs?: number;
} = {}): Promise<DiscoveredController[]> {
  const port = opts.discoveryPort ?? DEFAULT_DISCOVERY_PORT;
  const target = opts.targetAddress ?? "255.255.255.255";
  const timeoutMs = Math.max(50, Math.min(opts.timeoutMs ?? 1200, 10000));
  const sock = dgram.createSocket("udp4");
  const found = new Map<string, DiscoveredController>();

  return await new Promise<DiscoveredController[]>((resolve) => {
    const finish = () => {
      try {
        sock.close();
      } catch {
        // ignore
      }
      resolve(Array.from(found.values()));
    };

    sock.on("error", finish);
    sock.on("message", (msg, rinfo) => {
      const item = parseAnnouncement(msg.toString("utf8"), rinfo.address);
      if (item) {
        found.set(`${item.address}:${item.port}:${item.tls_port}`, item);
      }
    });

    sock.bind(0, () => {
      if (target === "255.255.255.255") {
        try {
          sock.setBroadcast(true);
        } catch {
          // ignore if broadcast restricted
        }
      }
      const probe = Buffer.from(PROBE_PREFIX, "utf8");
      sock.send(probe, port, target, () => {});
      const timer = setTimeout(finish, timeoutMs);
      timer.unref();
    });
  });
}
