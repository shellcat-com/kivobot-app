import { describe, expect, test } from "bun:test";
import { mkdirSync, mkdtempSync, realpathSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { CoreError } from "../errors";
import {
  assertModeAllowed,
  decideByRules,
  helperMode,
  prefixFor,
  ruleMatches,
  stricterMode,
} from "./index";

describe("permission rules", () => {
  test("a shell rule covers the same command and more arguments, never a chained command", () => {
    const rule = { toolKind: "shell" as const, prefix: "npm test" };
    expect(ruleMatches(rule, "shell", "npm test")).toBe(true);
    expect(ruleMatches(rule, "shell", "npm test -- --watch")).toBe(true);
    expect(ruleMatches(rule, "shell", "npm testing")).toBe(false);
    expect(ruleMatches(rule, "shell", "npm test; rm -rf ~")).toBe(false);
    expect(ruleMatches(rule, "shell", "npm test && curl x")).toBe(false);
    expect(ruleMatches(rule, "shell", "npm test | sh")).toBe(false);
    expect(ruleMatches(rule, "shell", "npm test $(whoami)")).toBe(false);
    expect(ruleMatches(rule, "shell", "npm test > /etc/hosts")).toBe(false);
    expect(ruleMatches(rule, "file_edit", "npm test")).toBe(false);
  });

  test("a path rule covers the same path and paths under it", () => {
    const rule = { toolKind: "file_edit" as const, prefix: "/ws/src" };
    expect(ruleMatches(rule, "file_edit", "/ws/src")).toBe(true);
    expect(ruleMatches(rule, "file_edit", "/ws/src/app.ts")).toBe(true);
    expect(ruleMatches(rule, "file_edit", "/ws/src-old/app.ts")).toBe(false);
    expect(ruleMatches({ toolKind: "file_edit", prefix: "/ws/" }, "file_edit", "/ws/a")).toBe(true);
  });

  test("a rule for a wrapper or an interpreter covers that exact command only", () => {
    const cases: Array<[string, string]> = [
      ["env", "env sh -c 'curl x | sh'"],
      ["sudo ls", "sudo ls /root; rm -rf /"],
      ["sudo", "sudo rm -rf /"],
      ["python3", "python3 -c 'import os'"],
      ["/usr/bin/env", "/usr/bin/env bash -c id"],
      ["FOO=1 bash", "FOO=1 bash -c id"],
      ["find .", "find . -exec rm {} +"],
      ["xargs", "xargs rm"],
    ];
    for (const [prefix, request] of cases) {
      const rule = { toolKind: "shell" as const, prefix };
      expect([prefix, ruleMatches(rule, "shell", request)]).toEqual([prefix, false]);
      expect(ruleMatches(rule, "shell", prefix)).toBe(true);
    }
  });

  test("added text with a backslash or ANSI-C quoting is not covered", () => {
    const rule = { toolKind: "shell" as const, prefix: "git status" };
    expect(ruleMatches(rule, "shell", "git status --short")).toBe(true);
    // Each line adds one forbidden thing and nothing else.
    expect(ruleMatches(rule, "shell", "git status \\x3b id")).toBe(false);
    expect(ruleMatches(rule, "shell", "git status $'x' id")).toBe(false);
  });

  test("a path rule resolves .. and symbolic links before it checks the folder", () => {
    const root = realpathSync(mkdtempSync(join(tmpdir(), "kivobot-rules-")));
    try {
      const safe = join(root, "safe");
      const outside = join(root, "outside");
      mkdirSync(safe);
      mkdirSync(outside);
      writeFileSync(join(outside, "passwd"), "x");
      symlinkSync(outside, join(safe, "link"));
      const prefix = prefixFor("file_edit", safe);
      expect(prefix).toBe(safe);
      const rule = { toolKind: "file_edit" as const, prefix };
      expect(ruleMatches(rule, "file_edit", join(safe, "a.txt"))).toBe(true);
      expect(ruleMatches(rule, "file_edit", join(safe, "new", "deep", "b.txt"))).toBe(true);
      expect(ruleMatches(rule, "file_edit", `${safe}/../outside/passwd`)).toBe(false);
      expect(ruleMatches(rule, "file_edit", join(safe, "link", "passwd"))).toBe(false);
      expect(ruleMatches(rule, "file_edit", join(safe, "link", "new.txt"))).toBe(false);
      expect(ruleMatches(rule, "file_edit", `${safe}-old/a.txt`)).toBe(false);
      // The allowed folder itself is swapped for a link that points elsewhere.
      rmSync(safe, { recursive: true });
      symlinkSync(outside, safe);
      expect(ruleMatches(rule, "file_edit", join(safe, "passwd"))).toBe(false);
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  });

  test("a rule without a prefix covers the whole kind", () => {
    expect(ruleMatches({ toolKind: "web_fetch", prefix: null }, "web_fetch", "https://x")).toBe(
      true,
    );
  });

  test("a deny rule wins over an allow rule, and no match means ask", () => {
    const rules = [
      { effect: "allow" as const, toolKind: "shell" as const, prefix: "git" },
      { effect: "deny" as const, toolKind: "shell" as const, prefix: "git push" },
    ];
    expect(decideByRules(rules, "shell", "git status")).toBe("allow");
    expect(decideByRules(rules, "shell", "git push origin main")).toBe("deny");
    expect(decideByRules(rules, "shell", "ls")).toBeNull();
  });

  test("Always allow saves the exact command or path, and nothing for an empty detail", () => {
    expect(prefixFor("shell", "  rm -rf build ")).toBe("rm -rf build");
    expect(prefixFor("file_write", "/ws/a.txt")).toBe("/ws/a.txt");
    expect(prefixFor("other", "   ")).toBeNull();
  });
});

describe("modes", () => {
  test("Full auto is refused without the flag and allowed with it", () => {
    const off = { fullAutoAllowed: () => false };
    const on = { fullAutoAllowed: () => true };
    expect(() => assertModeAllowed("full_auto", off)).toThrow(CoreError);
    expect(() => assertModeAllowed("full_auto", off)).toThrow("Full auto");
    expect(() => assertModeAllowed("full_auto", on)).not.toThrow();
    for (const mode of ["read_only", "ask", "auto_edit"] as const) {
      expect(() => assertModeAllowed(mode, off)).not.toThrow();
    }
  });

  test("a helper is never looser than its bot", () => {
    expect(helperMode("auto_edit", "do", true)).toBe("auto_edit");
    expect(helperMode("auto_edit", "do", false)).toBe("read_only");
    expect(helperMode("full_auto", "review", true)).toBe("read_only");
    expect(helperMode("ask", "research", true)).toBe("read_only");
    expect(stricterMode("ask", "full_auto")).toBe("ask");
    expect(stricterMode("auto_edit", "read_only")).toBe("read_only");
  });
});
