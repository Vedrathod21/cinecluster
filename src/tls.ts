import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { execFileSync } from "node:child_process";

export interface TlsMaterial {
  keyPem: string;
  certPem: string;
  fingerprintSha256: string;
  certPath: string;
  keyPath: string;
}

export function certFingerprintSha256(certPem: string): string {
  const x509 = new crypto.X509Certificate(certPem);
  return x509.fingerprint256.replace(/:/g, "").toLowerCase();
}

export function ensureTlsMaterial(tlsDir = "data/tls", extraSans: string[] = []): TlsMaterial {
  const resolvedDir = path.resolve(tlsDir);
  fs.mkdirSync(resolvedDir, { recursive: true, mode: 0o700 });
  const keyPath = path.join(resolvedDir, "server.key");
  const certPath = path.join(resolvedDir, "server.crt");

  const SAN_PATTERN = /^(DNS:[A-Za-z0-9.-]{1,253}|IP:[0-9a-fA-F:.]{2,45})$/;
  for (const entry of extraSans) {
    if (!SAN_PATTERN.test(entry)) {
      throw new Error(`Invalid TLS Subject Alternative Name: '${entry}'`);
    }
  }

  if (!fs.existsSync(keyPath) || !fs.existsSync(certPath)) {
    const sans = ["DNS:localhost", "IP:127.0.0.1", ...extraSans].join(",");
    const confPath = path.join(resolvedDir, "openssl.cnf");
    fs.writeFileSync(
      confPath,
      [
        "[req]",
        "distinguished_name = req_distinguished_name",
        "x509_extensions = v3_req",
        "prompt = no",
        "[req_distinguished_name]",
        "CN = cinecluster.local",
        "O = Cloud Dynasty CINECLUSTER",
        "[v3_req]",
        "keyUsage = critical, digitalSignature, keyEncipherment",
        "extendedKeyUsage = serverAuth",
        `subjectAltName = ${sans}`,
      ].join("\n"),
      { mode: 0o600 }
    );
    execFileSync(
      "openssl",
      [
        "req",
        "-x509",
        "-nodes",
        "-newkey",
        "rsa:2048",
        "-days",
        "365",
        "-keyout",
        keyPath,
        "-out",
        certPath,
        "-config",
        confPath,
      ],
      { stdio: "pipe" }
    );
    fs.chmodSync(keyPath, 0o600);
    fs.chmodSync(certPath, 0o644);
  }

  const keyPem = fs.readFileSync(keyPath, "utf8");
  const certPem = fs.readFileSync(certPath, "utf8");
  return {
    keyPem,
    certPem,
    fingerprintSha256: certFingerprintSha256(certPem),
    certPath,
    keyPath,
  };
}

export function verifyPinnedCertificate(
  rawDerCert: Buffer,
  expectedSha256Hex: string
): boolean {
  const actual = crypto.createHash("sha256").update(rawDerCert).digest("hex").toLowerCase();
  const expected = expectedSha256Hex.replace(/:/g, "").toLowerCase();
  if (actual.length !== expected.length) return false;
  return crypto.timingSafeEqual(Buffer.from(actual, "utf8"), Buffer.from(expected, "utf8"));
}
