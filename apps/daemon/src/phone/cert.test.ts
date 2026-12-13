import { afterEach, describe, expect, test } from "bun:test";
import { X509Certificate } from "node:crypto";
import { chmodSync, mkdtempSync, rmSync, statSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import {
  CERT_FILE,
  createPhoneCert,
  KEY_FILE,
  loadOrCreatePhoneCert,
  PHONE_DIR,
  RENEW_DAYS,
} from "./cert";

const DAY = 24 * 60 * 60 * 1000;
const dirs: string[] = [];
function temp(): string {
  const dir = mkdtempSync(join(tmpdir(), "kivobot-cert-"));
  dirs.push(dir);
  return dir;
}
afterEach(() => {
  for (const dir of dirs.splice(0)) rmSync(dir, { recursive: true, force: true });
});

const mode = (path: string) => statSync(path).mode & 0o777;

describe("the phone certificate", () => {
  test("ECDSA P-256, self-signed, for TLS servers, at most 825 days", () => {
    const now = new Date("2026-11-23T12:00:00Z");
    const made = createPhoneCert(now);
    const cert = new X509Certificate(made.certPem);
    expect(cert.publicKey.asymmetricKeyType).toBe("ec");
    expect(cert.publicKey.asymmetricKeyDetails?.namedCurve).toBe("prime256v1");
    expect(cert.verify(cert.publicKey)).toBe(true);
    expect(cert.subject).toBe("CN=KivoBot phone access");
    expect(cert.issuer).toBe(cert.subject);
    expect(cert.subjectAltName).toBe("DNS:kivobot.local");
    expect(cert.keyUsage).toEqual(["1.3.6.1.5.5.7.3.1"]);
    expect(cert.ca).toBe(false);
    const days = (Date.parse(cert.validTo) - Date.parse(cert.validFrom)) / DAY;
    expect(days).toBeLessThanOrEqual(825);
    expect(Date.parse(cert.validFrom)).toBeLessThan(now.getTime());
    expect(made.fingerprint).toBe(cert.fingerprint256);
    expect(made.fingerprint).toMatch(/^([0-9A-F]{2}:){31}[0-9A-F]{2}$/);
  });

  test("two installs get two keys", () => {
    expect(createPhoneCert().fingerprint).not.toBe(createPhoneCert().fingerprint);
  });

  test("made on first use with the key at 0600 in a 0700 folder, then reused", () => {
    const data = temp();
    const first = loadOrCreatePhoneCert(data);
    expect(first.created).toBe(true);
    const dir = join(data, PHONE_DIR);
    expect(mode(dir)).toBe(0o700);
    expect(mode(join(dir, KEY_FILE))).toBe(0o600);
    expect(mode(join(dir, CERT_FILE))).toBe(0o600);
    const again = loadOrCreatePhoneCert(data);
    expect(again.created).toBe(false);
    expect(again.fingerprint).toBe(first.fingerprint);
  });

  test("a key file that others can read is put back to 0600", () => {
    const data = temp();
    loadOrCreatePhoneCert(data);
    const dir = join(data, PHONE_DIR);
    chmodSync(join(dir, KEY_FILE), 0o644);
    chmodSync(dir, 0o755);
    loadOrCreatePhoneCert(data);
    expect(mode(join(dir, KEY_FILE))).toBe(0o600);
    expect(mode(dir)).toBe(0o700);
  });

  test("a damaged or mismatched pair is replaced", () => {
    const data = temp();
    const first = loadOrCreatePhoneCert(data);
    writeFileSync(join(data, PHONE_DIR, KEY_FILE), createPhoneCert().keyPem);
    const second = loadOrCreatePhoneCert(data);
    expect(second.created).toBe(true);
    expect(second.fingerprint).not.toBe(first.fingerprint);
    writeFileSync(join(data, PHONE_DIR, CERT_FILE), "not a certificate");
    expect(loadOrCreatePhoneCert(data).created).toBe(true);
  });

  test("made again when fewer than 30 days remain", () => {
    const data = temp();
    const start = new Date("2026-11-23T12:00:00Z");
    const first = loadOrCreatePhoneCert(data, start);
    const later = new Date(first.notAfter.getTime() - (RENEW_DAYS + 1) * DAY);
    expect(loadOrCreatePhoneCert(data, later).created).toBe(false);
    const nearEnd = new Date(first.notAfter.getTime() - (RENEW_DAYS - 1) * DAY);
    const renewed = loadOrCreatePhoneCert(data, nearEnd);
    expect(renewed.created).toBe(true);
    expect(renewed.notAfter.getTime()).toBeGreaterThan(first.notAfter.getTime());
  });
});
