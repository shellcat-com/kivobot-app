import { describe, expect, test } from "bun:test";
import { createHash } from "node:crypto";
import { qrMatrix, qrPath, versionFor } from "./qr";

// The encoder's output was checked with Apple's own QR reader (CIDetector): every mask,
// versions 1 to 10, five texts, 45 codes, all read back exactly. The hashes below are two
// of those codes, so a change that breaks the encoder fails here.

function hash(text: string): string {
  const m = qrMatrix(text);
  return createHash("sha256")
    .update(m.map((r) => r.map((b) => (b ? "1" : "0")).join("")).join("\n"))
    .digest("hex");
}

describe("QR encoder", () => {
  test("matches codes Apple's reader decoded", () => {
    expect(hash("a")).toBe("e8ab680854e4019c4ac89bd0e19dfe1f7e967f3cafd048091b3e3ec474b6f431");
    expect(hash("https://192.168.1.20:47150/#pair=12345678")).toBe(
      "3ff06618daf2712850762f9258d5d28117efdf15310fa48849568457f5e1ac00",
    );
  });

  test("sizes follow the version", () => {
    expect(versionFor(14)).toBe(1);
    expect(versionFor(15)).toBe(2);
    expect(versionFor(213)).toBe(10);
    expect(versionFor(214)).toBeNull();
    expect(qrMatrix("a")).toHaveLength(21);
    expect(qrMatrix("x".repeat(213))).toHaveLength(57);
    expect(() => qrMatrix("x".repeat(214))).toThrow();
  });

  test("finder patterns in three corners", () => {
    const m = qrMatrix("https://192.168.1.20:47150/");
    const n = m.length;
    for (const [x0, y0] of [
      [0, 0],
      [n - 7, 0],
      [0, n - 7],
    ] as const) {
      for (let i = 0; i < 7; i++) {
        expect(m[y0]?.[x0 + i]).toBe(true);
        expect(m[y0 + 6]?.[x0 + i]).toBe(true);
        expect(m[y0 + i]?.[x0]).toBe(true);
      }
      expect(m[y0 + 1]?.[x0 + 1]).toBe(false);
      expect(m[y0 + 3]?.[x0 + 3]).toBe(true);
    }
  });

  test("the path draws one rectangle per dark run", () => {
    expect(qrPath([[true, true, false, true]])).toBe("M0 0h2v1h-2zM3 0h1v1h-1z");
  });
});
