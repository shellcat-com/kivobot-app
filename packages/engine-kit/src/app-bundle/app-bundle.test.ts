import { describe, expect, test } from "bun:test";
import {
  helperCommand,
  helperFromArgv,
  isCompiled,
  isCompiledDir,
  resourcePath,
  resourcesDirFor,
} from "./index";

describe("app-bundle", () => {
  test("knows Bun's virtual folder on each system", () => {
    expect(isCompiledDir("/$bunfs/root")).toBe(true);
    expect(isCompiledDir("B:\\~BUN\\root")).toBe(true);
    expect(isCompiledDir("B:/~BUN/root")).toBe(true);
    expect(isCompiledDir("/Users/someone/kivobot/packages/engine-kit/src")).toBe(false);
    expect(isCompiledDir("C:\\Users\\someone\\~BUNNY")).toBe(false);
  });

  test("from the repository there is no resources folder", () => {
    expect(isCompiled()).toBe(false);
    expect(resourcePath("migrations")).toBeNull();
    expect(
      resourcesDirFor({
        compiled: false,
        execPath: "/Applications/KivoBot.app/Contents/MacOS/kivobotd",
      }),
    ).toBeNull();
  });

  test("the compiled daemon finds the resources in the Mac app", () => {
    const dir = resourcesDirFor({
      compiled: true,
      execPath: "/tmp/copy/KivoBot.app/Contents/MacOS/kivobotd",
    });
    expect(dir).toBe("/tmp/copy/KivoBot.app/Contents/Resources/kivobot-files");
  });

  test("other layouts look next to the executable", () => {
    expect(resourcesDirFor({ compiled: true, execPath: "/usr/lib/kivobot/kivobotd" })).toBe(
      "/usr/lib/kivobot/kivobot-files",
    );
  });

  test("a Linux package keeps the files in usr/lib/<app> (T55)", () => {
    const has = (dirs: string[]) => (path: string) => dirs.includes(path);
    const execPath = "/usr/bin/kivobotd";
    const system = "linux" as const;
    expect(
      resourcesDirFor({
        compiled: true,
        execPath,
        system,
        exists: has(["/usr/lib/KivoBot/kivobot-files"]),
      }),
    ).toBe("/usr/lib/KivoBot/kivobot-files");
    expect(
      resourcesDirFor({
        compiled: true,
        execPath,
        system,
        exists: has(["/usr/lib/kivobot/kivobot-files"]),
      }),
    ).toBe("/usr/lib/kivobot/kivobot-files");
    // Neither there: next to the executable, as before.
    expect(resourcesDirFor({ compiled: true, execPath, system, exists: has([]) })).toBe(
      "/usr/bin/kivobot-files",
    );
    // An AppImage mounts the same layout under its own folder.
    expect(
      resourcesDirFor({
        compiled: true,
        execPath: "/tmp/.mount_KivoB1/usr/bin/kivobotd",
        system,
        exists: has(["/tmp/.mount_KivoB1/usr/lib/KivoBot/kivobot-files"]),
      }),
    ).toBe("/tmp/.mount_KivoB1/usr/lib/KivoBot/kivobot-files");
  });

  test("the usr/lib lookup is for Linux only: never on macOS or Windows", () => {
    const asked: string[] = [];
    // A folder that says yes to everything: only Linux may ask it.
    const exists = (path: string) => {
      asked.push(path);
      return true;
    };
    const execPath = "/usr/local/bin/kivobotd";
    for (const system of ["mac", "windows"] as const) {
      expect(resourcesDirFor({ compiled: true, execPath, system, exists })).toBe(
        "/usr/local/bin/kivobot-files",
      );
    }
    expect(asked).toEqual([]);
    // This Mac, with the system left to the default.
    if (process.platform === "darwin") {
      expect(resourcesDirFor({ compiled: true, execPath, exists })).toBe(
        "/usr/local/bin/kivobot-files",
      );
      expect(asked).toEqual([]);
    }
    expect(resourcesDirFor({ compiled: true, execPath, system: "linux", exists })).toBe(
      "/usr/local/lib/KivoBot/kivobot-files",
    );
    // The Mac app's own layout is the same whatever the lookup.
    expect(
      resourcesDirFor({
        compiled: true,
        execPath: "/Applications/KivoBot.app/Contents/MacOS/kivobotd",
        system: "mac",
        exists,
      }),
    ).toBe("/Applications/KivoBot.app/Contents/Resources/kivobot-files");
  });

  test("KIVOBOT_RESOURCES_DIR does not move the resources folder", () => {
    const before = process.env.KIVOBOT_RESOURCES_DIR;
    process.env.KIVOBOT_RESOURCES_DIR = "/opt/kivobot/res";
    try {
      const execPath = "/tmp/copy/KivoBot.app/Contents/MacOS/kivobotd";
      expect(resourcesDirFor({ compiled: true, execPath })).toBe(
        "/tmp/copy/KivoBot.app/Contents/Resources/kivobot-files",
      );
      expect(resourcesDirFor({ compiled: false, execPath })).toBeNull();
    } finally {
      if (before === undefined) delete process.env.KIVOBOT_RESOURCES_DIR;
      else process.env.KIVOBOT_RESOURCES_DIR = before;
    }
  });

  test("a helper runs as the script under Bun, or as the compiled daemon with a flag", () => {
    expect(helperCommand("acp-bridge", "/repo/main.ts", false, "/bin/bun")).toEqual([
      "/bin/bun",
      "/repo/main.ts",
    ]);
    const compiled = helperCommand("probe-runner", "/$bunfs/root/x.ts", true, "/a/kivobotd");
    expect(compiled).toEqual(["/a/kivobotd", "--kivobot-helper=probe-runner"]);
    expect(helperFromArgv(["bun", "/$bunfs/root/kivobotd", ...compiled.slice(1)])).toBe(
      "probe-runner",
    );
    expect(helperFromArgv(["bun", "x", "--kivobot-helper=acp-bridge"])).toBe("acp-bridge");
    expect(helperFromArgv(["bun", "x", "--reuse"])).toBeNull();
    expect(helperFromArgv(["bun", "x", "--kivobot-helper=other"])).toBeNull();
    expect(helperFromArgv(["bun", "x"])).toBeNull();
  });
});
