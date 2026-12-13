import { afterEach, describe, expect, test } from "bun:test";
import { chmodSync, existsSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { findBinary, resetPathCache, resolvePath } from "./path";

afterEach(() => resetPathCache());

function tempHome(): string {
  return mkdtempSync(join(tmpdir(), "kivo-path-"));
}

function script(file: string, body: string): string {
  writeFileSync(file, `#!/bin/sh\n${body}\n`);
  chmodSync(file, 0o755);
  return file;
}

describe("resolvePath", () => {
  test("with PATH=/usr/bin:/bin, a binary in /opt/homebrew/bin is still found", async () => {
    const path = await resolvePath({
      shell: "/bin/sh",
      env: { PATH: "/usr/bin:/bin", HOME: tempHome() },
      refresh: true,
    });
    expect(path.split(":")).toContain("/opt/homebrew/bin");
    // On this Mac Homebrew lives there. Elsewhere the folder check above is the proof.
    if (existsSync("/opt/homebrew/bin/brew")) {
      expect(findBinary("brew", path)).toBe("/opt/homebrew/bin/brew");
    }
  });

  test("the shell's PATH comes first, then the fallback folders, without duplicates", async () => {
    const home = tempHome();
    const shell = script(
      join(home, "fake-shell"),
      // A noisy login shell: text before and after the PATH must not leak into it.
      `echo "Welcome"; printf '__KIVOBOT_PATH_START__%s__KIVOBOT_PATH_END__' "/a:/opt/homebrew/bin:/b:/a"; echo bye`,
    );
    const path = await resolvePath({ shell, env: { PATH: "/x" }, home, refresh: true });
    expect(path.split(":")).toEqual([
      "/a",
      "/opt/homebrew/bin",
      "/b",
      join(home, ".local/bin"),
      "/usr/local/bin",
      join(home, ".bun/bin"),
    ]);
  });

  test("entries that are not full paths are dropped", async () => {
    const home = tempHome();
    const shell = script(
      join(home, "fake-shell"),
      `printf '__KIVOBOT_PATH_START__%s__KIVOBOT_PATH_END__' ".:/a:bin:./node_modules/.bin::../x:/b"`,
    );
    const path = await resolvePath({ shell, env: { PATH: "/x" }, home, refresh: true });
    expect(path.split(":").slice(0, 2)).toEqual(["/a", "/b"]);
    for (const dir of path.split(":")) expect(dir.startsWith("/")).toBe(true);

    const windows = await resolvePath({
      system: "windows",
      env: { Path: "C:\\Tools;.;bin;\\\\server\\share;D:/x" },
      home: "C:\\Users\\dev",
      refresh: true,
    });
    const dirs = windows.split(";");
    expect(dirs.slice(0, 3)).toEqual(["C:\\Tools", "\\\\server\\share", "D:/x"]);
    expect(dirs).not.toContain(".");
    expect(dirs).not.toContain("bin");
  });

  test("a shell that hangs is cut off after its timeout; the process PATH is used", async () => {
    const home = tempHome();
    const shell = script(join(home, "slow-shell"), "sleep 30");
    const started = Date.now();
    const path = await resolvePath({
      shell,
      env: { PATH: "/usr/bin:/bin" },
      home,
      timeoutMs: 200,
      refresh: true,
    });
    expect(Date.now() - started).toBeLessThan(3_000);
    expect(path.split(":").slice(0, 3)).toEqual(["/usr/bin", "/bin", join(home, ".local/bin")]);
  });

  test("the answer is cached until refresh", async () => {
    const home = tempHome();
    const first = await resolvePath({ shell: "/nonexistent", env: { PATH: "/one" }, home });
    const second = await resolvePath({ shell: "/nonexistent", env: { PATH: "/two" }, home });
    expect(second).toBe(first);
    const third = await resolvePath({
      shell: "/nonexistent",
      env: { PATH: "/two" },
      home,
      refresh: true,
    });
    expect(third.startsWith("/two:")).toBe(true);
  });
});

describe("findBinary", () => {
  test("finds the first executable file, skips folders and plain files", () => {
    const root = tempHome();
    try {
      const a = join(root, "a");
      const b = join(root, "b");
      mkdirSync(a);
      mkdirSync(b);
      mkdirSync(join(a, "tool"));
      writeFileSync(join(b, "tool"), "not executable");
      const c = join(root, "c");
      mkdirSync(c);
      script(join(c, "tool"), "exit 0");
      expect(findBinary("tool", [a, b, c].join(":"))).toBe(join(c, "tool"));
      expect(findBinary("missing", [a, b, c].join(":"))).toBeNull();
      expect(findBinary(join(c, "tool"), "")).toBe(join(c, "tool"));
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  });
});

// T55: the Windows and Linux branches, with the system passed in. No shell is asked on
// Windows, and the bare name is tried with PATHEXT endings.
describe("other systems (untested there)", () => {
  test("Windows never asks a shell and uses its own Path, then the usual folders", async () => {
    const home = tempHome();
    try {
      const marker = join(home, "asked");
      const shell = script(join(home, "shell"), `touch ${marker}; printf '/from/shell'`);
      const path = await resolvePath({
        shell,
        env: { Path: "C:\\Windows\\system32;C:\\tools" },
        home: "C:\\Users\\me",
        refresh: true,
        system: "windows",
      });
      expect(existsSync(marker)).toBe(false);
      expect(path.split(";")).toEqual([
        "C:\\Windows\\system32",
        "C:\\tools",
        "C:\\Users\\me\\AppData\\Roaming\\npm",
        "C:\\Users\\me\\.bun\\bin",
        "C:\\Users\\me\\.local\\bin",
        "C:\\Users\\me\\scoop\\shims",
      ]);
    } finally {
      rmSync(home, { recursive: true, force: true });
    }
  });

  test("Linux asks the login shell and adds no Homebrew folder", async () => {
    const home = tempHome();
    try {
      const shell = script(
        join(home, "shell"),
        `printf '__KIVOBOT_PATH_START__/from/shell__KIVOBOT_PATH_END__'`,
      );
      const path = await resolvePath({ shell, env: {}, home, refresh: true, system: "linux" });
      const dirs = path.split(":");
      expect(dirs[0]).toBe("/from/shell");
      expect(dirs).not.toContain("/opt/homebrew/bin");
      expect(dirs).toContain("/snap/bin");
    } finally {
      rmSync(home, { recursive: true, force: true });
    }
  });

  test("Windows finds claude.cmd for claude, without a run bit", () => {
    const root = tempHome();
    try {
      const a = join(root, "a");
      const b = join(root, "b");
      mkdirSync(a);
      mkdirSync(b);
      writeFileSync(join(b, "claude.cmd"), "@echo off");
      expect(findBinary("claude", [a, b].join(";"), "windows")).toBe(join(b, "claude.cmd"));
      expect(findBinary("claude", [a, b].join(";"), "linux")).toBeNull();
      expect(findBinary("missing", [a, b].join(";"), "windows")).toBeNull();
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  });
});
