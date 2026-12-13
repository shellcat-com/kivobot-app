import {
  createHash,
  createPrivateKey,
  generateKeyPairSync,
  type KeyObject,
  randomBytes,
  sign,
  X509Certificate,
} from "node:crypto";
import {
  chmodSync,
  existsSync,
  mkdirSync,
  readFileSync,
  renameSync,
  rmSync,
  statSync,
  writeFileSync,
} from "node:fs";
import { join } from "node:path";

// The phone listener's certificate (T54): self-signed, one per install, made on first use.
// ECDSA P-256 with SHA-256. The key is written with mode 0600 in <data>/phone/, a folder
// with mode 0700. Nothing is sent anywhere and no other program runs: the certificate is
// built here in DER from node:crypto's key and signature, so it works the same on every
// system.
//
// Apple's rules for TLS server certificates apply even to self-signed ones the user
// accepts: a subject alternative name, the server-auth extended key use, and at most 825
// days. The certificate lasts 820 days and is made again when fewer than 30 remain. Its
// name does not include the address, which can change, so the fingerprint the user
// compared stays the same while the certificate lasts.

export const PHONE_DIR = "phone";
export const CERT_FILE = "cert.pem";
export const KEY_FILE = "key.pem";
export const CERT_DAYS = 820;
export const RENEW_DAYS = 30;
const DAY_MS = 24 * 60 * 60 * 1000;
const COMMON_NAME = "KivoBot phone access";
const DNS_NAME = "kivobot.local";

export interface PhoneCert {
  certPem: string;
  keyPem: string;
  /** SHA-256 of the certificate's DER, as upper-case hex pairs joined by colons. */
  fingerprint: string;
  notAfter: Date;
}

// --- A minimal DER writer: just what one certificate needs. ---

function concat(parts: Uint8Array[]): Uint8Array {
  const out = new Uint8Array(parts.reduce((n, p) => n + p.length, 0));
  let at = 0;
  for (const part of parts) {
    out.set(part, at);
    at += part.length;
  }
  return out;
}

function lengthBytes(n: number): Uint8Array {
  if (n < 0x80) return Uint8Array.of(n);
  const bytes: number[] = [];
  for (let v = n; v > 0; v >>= 8) bytes.unshift(v & 0xff);
  return Uint8Array.of(0x80 | bytes.length, ...bytes);
}

function tlv(tag: number, content: Uint8Array): Uint8Array {
  return concat([Uint8Array.of(tag), lengthBytes(content.length), content]);
}

const seq = (...parts: Uint8Array[]) => tlv(0x30, concat(parts));
const set = (...parts: Uint8Array[]) => tlv(0x31, concat(parts));
const explicit = (n: number, content: Uint8Array) => tlv(0xa0 + n, content);
const octets = (content: Uint8Array) => tlv(0x04, content);
const bits = (content: Uint8Array, unused = 0) =>
  tlv(0x03, concat([Uint8Array.of(unused), content]));
const utf8 = (text: string) => tlv(0x0c, new TextEncoder().encode(text));
const TRUE = Uint8Array.of(0x01, 0x01, 0xff);

/** A non-negative INTEGER from big-endian bytes. */
function integer(bytes: Uint8Array): Uint8Array {
  let start = 0;
  while (start < bytes.length - 1 && bytes[start] === 0) start++;
  const trimmed = bytes.subarray(start);
  const pad = (trimmed[0] ?? 0) & 0x80 ? Uint8Array.of(0) : new Uint8Array(0);
  return tlv(0x02, concat([pad, trimmed]));
}

function oid(dotted: string): Uint8Array {
  const parts = dotted.split(".").map(Number);
  const [a = 0, b = 0, ...rest] = parts;
  const out: number[] = [a * 40 + b];
  for (const value of rest) {
    const chunk: number[] = [];
    let v = value;
    do {
      chunk.unshift(v & 0x7f);
      v = Math.floor(v / 128);
    } while (v > 0);
    for (let i = 0; i < chunk.length - 1; i++) chunk[i] = (chunk[i] ?? 0) | 0x80;
    out.push(...chunk);
  }
  return tlv(0x06, Uint8Array.from(out));
}

/** UTCTime until 2049, GeneralizedTime from 2050 (RFC 5280, 4.1.2.5). */
function time(date: Date): Uint8Array {
  const iso = date.toISOString();
  const digits = iso.slice(0, 19).replace(/[-:T]/g, "");
  const year = date.getUTCFullYear();
  if (year < 2050) return tlv(0x17, new TextEncoder().encode(`${digits.slice(2)}Z`));
  return tlv(0x18, new TextEncoder().encode(`${digits}Z`));
}

function extension(id: string, value: Uint8Array, critical = false): Uint8Array {
  return critical ? seq(oid(id), TRUE, octets(value)) : seq(oid(id), octets(value));
}

const ECDSA_SHA256 = "1.2.840.10045.4.3.2";

/** Makes a new key and a self-signed certificate for it. */
export function createPhoneCert(now: Date = new Date()): PhoneCert {
  const { privateKey, publicKey } = generateKeyPairSync("ec", { namedCurve: "P-256" });
  const spki = new Uint8Array(publicKey.export({ type: "spki", format: "der" }));
  const serial = new Uint8Array(randomBytes(16));
  serial[0] = ((serial[0] ?? 0) & 0x7f) | 0x01;
  const name = seq(set(seq(oid("2.5.4.3"), utf8(COMMON_NAME))));
  const notBefore = new Date(now.getTime() - DAY_MS);
  const notAfter = new Date(now.getTime() + CERT_DAYS * DAY_MS);
  // The key's own bits, for the subject key identifier (RFC 5280, 4.2.1.2, method 1).
  const keyBits = spki.subarray(spki.length - 65);
  const keyId = new Uint8Array(createHash("sha1").update(keyBits).digest());
  const extensions = seq(
    extension("2.5.29.19", seq(), true),
    // digitalSignature only.
    extension("2.5.29.15", bits(Uint8Array.of(0x80), 7), true),
    extension("2.5.29.37", seq(oid("1.3.6.1.5.5.7.3.1"))),
    extension("2.5.29.17", seq(tlv(0x82, new TextEncoder().encode(DNS_NAME)))),
    extension("2.5.29.14", octets(keyId)),
  );
  const algorithm = seq(oid(ECDSA_SHA256));
  const tbs = seq(
    explicit(0, integer(Uint8Array.of(2))),
    integer(serial),
    algorithm,
    name,
    seq(time(notBefore), time(notAfter)),
    name,
    spki,
    explicit(3, extensions),
  );
  const signature = new Uint8Array(sign("sha256", tbs, privateKey));
  const der = seq(tbs, algorithm, bits(signature));
  const certPem = pem("CERTIFICATE", der);
  const keyPem = privateKey.export({ type: "pkcs8", format: "pem" }).toString();
  return { certPem, keyPem, fingerprint: fingerprintOf(der), notAfter };
}

function pem(label: string, der: Uint8Array): string {
  const b64 = Buffer.from(der).toString("base64");
  const lines = b64.match(/.{1,64}/g) ?? [];
  return `-----BEGIN ${label}-----\n${lines.join("\n")}\n-----END ${label}-----\n`;
}

export function fingerprintOf(der: Uint8Array): string {
  const hex = createHash("sha256").update(der).digest("hex").toUpperCase();
  return (hex.match(/.{2}/g) ?? []).join(":");
}

/** Reads a stored certificate, or null when it is missing, damaged, or not for this key. */
function readStored(dir: string, now: Date): PhoneCert | null {
  const certPath = join(dir, CERT_FILE);
  const keyPath = join(dir, KEY_FILE);
  if (!existsSync(certPath) || !existsSync(keyPath)) return null;
  try {
    const certPem = readFileSync(certPath, "utf8");
    const keyPem = readFileSync(keyPath, "utf8");
    const cert = new X509Certificate(certPem);
    const key: KeyObject = createPrivateKey(keyPem);
    if (key.asymmetricKeyType !== "ec" || key.asymmetricKeyDetails?.namedCurve !== "prime256v1") {
      return null;
    }
    if (!cert.checkPrivateKey(key)) return null;
    const notAfter = new Date(cert.validTo);
    if (Number.isNaN(notAfter.getTime())) return null;
    if (notAfter.getTime() - now.getTime() < RENEW_DAYS * DAY_MS) return null;
    return { certPem, keyPem, fingerprint: fingerprintOf(new Uint8Array(cert.raw)), notAfter };
  } catch {
    return null;
  }
}

/** Writes a file through a temporary name, so a crash never leaves half a key. */
function writePrivate(path: string, text: string): void {
  const temp = `${path}.${process.pid}.tmp`;
  try {
    writeFileSync(temp, text, { mode: 0o600, flag: "w" });
    chmodSync(temp, 0o600);
    renameSync(temp, path);
  } finally {
    rmSync(temp, { force: true });
  }
}

/** Puts a file or folder back to `mode` when it allows more than that. */
function tighten(path: string, mode: number): void {
  if (process.platform === "win32" || !existsSync(path)) return;
  if ((statSync(path).mode & 0o777) !== mode) chmodSync(path, mode);
}

/**
 * The install's certificate: the stored one while it is good, otherwise a new one, saved
 * before it is returned. The folder ends at mode 0700 and the key at 0600.
 */
export function loadOrCreatePhoneCert(
  dataDir: string,
  now: Date = new Date(),
): PhoneCert & { created: boolean } {
  const dir = join(dataDir, PHONE_DIR);
  mkdirSync(dir, { recursive: true, mode: 0o700 });
  tighten(dir, 0o700);
  const stored = readStored(dir, now);
  if (stored) {
    tighten(join(dir, KEY_FILE), 0o600);
    tighten(join(dir, CERT_FILE), 0o600);
    return { ...stored, created: false };
  }
  const made = createPhoneCert(now);
  // The key first: a certificate on disk without its key is read as damaged and made again.
  writePrivate(join(dir, KEY_FILE), made.keyPem);
  writePrivate(join(dir, CERT_FILE), made.certPem);
  return { ...made, created: true };
}
