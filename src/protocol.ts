import crypto from "node:crypto";

export const VERSION = "0.2.0";
export const PROTOCOL_VERSION = 2;
export const DEFAULT_DISCOVERY_PORT = 48655;
export const MAGIC = "CINECLUSTER/2";
export const PROOF_WINDOW_S = 60;

export function sha256Hex(data: string | Buffer): string {
  return crypto.createHash("sha256").update(data).digest("hex");
}

export function hmacHex(key: string, msg: string): string {
  return crypto.createHmac("sha256", key).update(msg).digest("hex");
}

export function timingSafeEqualStr(a: string, b: string): boolean {
  const aBuf = Buffer.from(a, "utf8");
  const bBuf = Buffer.from(b, "utf8");
  if (aBuf.length !== bBuf.length) {
    return false;
  }
  return crypto.timingSafeEqual(aBuf, bBuf);
}

export function hashPasswordScrypt(passcode: string): string {
  const salt = crypto.randomBytes(16).toString("hex");
  const derived = crypto.scryptSync(passcode, salt, 64).toString("hex");
  return `scrypt:${salt}:${derived}`;
}

export function verifyPasswordScrypt(passcode: string, stored: string): boolean {
  const parts = stored.split(":");
  if (parts.length !== 3 || parts[0] !== "scrypt") {
    return false;
  }
  const [, salt, expectedHex] = parts;
  const derivedHex = crypto.scryptSync(passcode, salt, 64).toString("hex");
  return timingSafeEqualStr(derivedHex, expectedHex);
}

export function makeProof(
  secret: string,
  name: string,
  ts?: number,
  nonce?: string
): { ts: number; nonce: string; proof: string } {
  const stamp = ts === undefined ? Math.floor(Date.now() / 1000) : Math.trunc(ts);
  const proofNonce = nonce ?? crypto.randomBytes(12).toString("hex");
  const msg = proofNonce
    ? `register:${name}:${stamp}:${proofNonce}`
    : `register:${name}:${stamp}`;
  return { ts: stamp, nonce: proofNonce, proof: hmacHex(secret, msg) };
}

export function verifyProof(
  secret: string,
  name: string,
  ts: unknown,
  proof: unknown,
  now?: number,
  nonce?: unknown
): boolean {
  const parsed = Number(ts);
  if (!Number.isFinite(parsed) || !Number.isInteger(parsed)) {
    return false;
  }
  const current = now === undefined ? Date.now() / 1000 : now;
  if (Math.abs(current - parsed) > PROOF_WINDOW_S) {
    return false;
  }
  const nonceStr = typeof nonce === "string" && nonce.length > 0 ? nonce : "";
  const msg = nonceStr
    ? `register:${name}:${parsed}:${nonceStr}`
    : `register:${name}:${parsed}`;
  const expected = hmacHex(secret, msg);
  return timingSafeEqualStr(expected, String(proof ?? ""));
}

export function newId(prefix: string): string {
  return `${prefix}_${crypto.randomBytes(4).toString("hex")}`;
}

export function newToken(): string {
  return crypto.randomBytes(32).toString("hex");
}
