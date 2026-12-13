import { describe, expect, test } from "bun:test";
import { collectCopy, fill } from "../i18n/collect";
import { copy, t } from "./en";

function leaves(node: unknown, path = ""): Array<[string, unknown]> {
  if (typeof node !== "object" || node === null) return [[path, node]];
  return Object.entries(node).flatMap(([k, v]) => leaves(v, path ? `${path}.${k}` : k));
}

describe("copy", () => {
  test("en.ts collects every copy file under its file name", () => {
    // Other features add their own files, so check the ones this suite knows about.
    for (const key of ["bots", "chat", "connections", "onboarding", "settings", "shell"]) {
      expect(Object.keys(copy)).toContain(key);
    }
  });

  test("every value is a string", () => {
    for (const [key, value] of leaves(copy)) expect(typeof value, key).toBe("string");
  });

  test("t reads a key and fills its slots", () => {
    expect(t("chat.send")).toBe("Send");
    expect(t("chat.placeholder", { name: "Kivo" })).toBe("Message Kivo");
    expect(t("shell.state.waiting_user")).toBe("Needs you");
  });

  test("the collector skips en.ts, files starting with _, and tests", () => {
    const book = collectCopy({
      "./chat.ts": { default: { a: "A" } },
      "./en.ts": { default: {} },
      "./_shared.ts": { default: {} },
      "./x.test.ts": { default: {} },
    });
    expect(book).toEqual({ chat: { a: "A" } });
    expect(() => collectCopy({ "./bad.ts": { default: "text" as never } })).toThrow("bad.ts");
  });

  test("copy follows the voice rules: no exclamation marks, no OK or Submit buttons", () => {
    for (const [key, value] of leaves(copy)) {
      expect(String(value), key).not.toContain("!");
      expect(["OK", "Submit"]).not.toContain(String(value));
    }
    expect(fill("{a} and {b}", { a: 1 })).toBe("1 and {b}");
  });
});
