import { describe, expect, test } from "bun:test";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { chromiumBins, findChromium, playwrightCacheDir } from "./chromium";

// Where the cached Chromium is on each system (T55). Windows and Linux are untested there.

describe("the cached Chromium on each system", () => {
  test("Playwright's cache folder per system", () => {
    expect(playwrightCacheDir("mac", {}, "/Users/me")).toBe(
      "/Users/me/Library/Caches/ms-playwright",
    );
    expect(playwrightCacheDir("linux", {}, "/home/me")).toBe("/home/me/.cache/ms-playwright");
    expect(playwrightCacheDir("linux", { XDG_CACHE_HOME: "/c" }, "/home/me")).toBe(
      "/c/ms-playwright",
    );
    expect(playwrightCacheDir("windows", { LOCALAPPDATA: "/L" }, "/h")).toBe("/L/ms-playwright");
  });

  test("finds the newest Linux build in a cache folder", () => {
    const cache = mkdtempSync(join(tmpdir(), "kivo-chromium-"));
    try {
      for (const build of ["1200", "1248"]) {
        const bin = join(cache, `chromium_headless_shell-${build}`, chromiumBins("linux").headless);
        mkdirSync(join(bin, ".."), { recursive: true });
        writeFileSync(bin, "");
      }
      const found = findChromium({}, cache, "linux");
      expect(found.headless).toBe(
        join(
          cache,
          "chromium_headless_shell-1248",
          "chrome-headless-shell-linux64/chrome-headless-shell",
        ),
      );
      expect(found.headed).toBeNull();
      expect(findChromium({}, cache, "windows").headless).toBeNull();
      expect(chromiumBins("windows").headed).toBe("chrome-win64/chrome.exe");
    } finally {
      rmSync(cache, { recursive: true, force: true });
    }
  });
});
