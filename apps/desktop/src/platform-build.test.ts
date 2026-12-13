import { describe, expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import {
  BUILD_TARGETS,
  buildSteps,
  icoFromPng,
  MAC_ONLY_RESOURCES,
  resourcesFor,
  sidecarName,
  targetFor,
} from "./platform-build";

// The Windows and Linux build plan (T55). Nothing is built here: these check the plan only.

describe("platform-build", () => {
  test("a target for Windows x64 and Linux x64 and arm64, none for a Mac", () => {
    expect(targetFor("win32", "x64")?.rustTriple).toBe("x86_64-pc-windows-msvc");
    expect(targetFor("linux", "x64")?.bunTarget).toBe("bun-linux-x64");
    expect(targetFor("linux", "arm64")?.rustTriple).toBe("aarch64-unknown-linux-gnu");
    expect(targetFor("darwin", "arm64")).toBeNull();
    expect(targetFor("win32", "arm64")).toBeNull();
  });

  test("the sidecar is named for the Rust target, with .exe on Windows", () => {
    const windows = targetFor("win32", "x64");
    const linux = targetFor("linux", "x64");
    if (!windows || !linux) throw new Error("missing target");
    expect(sidecarName(windows)).toBe("kivobotd-x86_64-pc-windows-msvc.exe");
    expect(sidecarName(linux)).toBe("kivobotd-x86_64-unknown-linux-gnu");
  });

  test("Windows makes NSIS and MSI, Linux AppImage and deb", () => {
    expect(BUILD_TARGETS.find((t) => t.system === "windows")?.bundles).toEqual(["nsis", "msi"]);
    for (const t of BUILD_TARGETS.filter((t) => t.system === "linux")) {
      expect(t.bundles).toEqual(["appimage", "deb"]);
    }
  });

  test("the Mac scripts and the EventKit source do not ship elsewhere", () => {
    const shipped = resourcesFor().map((r) => r.to);
    expect(shipped).toEqual(["web", "migrations", "playwright-core"]);
    for (const name of MAC_ONLY_RESOURCES) expect(shipped).not.toContain(name);
  });

  test("the steps compile the daemon without bunfig or .env, then run tauri build", () => {
    const target = targetFor("win32", "x64");
    if (!target) throw new Error("missing target");
    const steps = buildSteps(target, {
      bun: "bun",
      repo: "/r",
      desktop: "/r/apps/desktop",
      stage: "/s",
    });
    const compile = steps.before[1]?.argv ?? [];
    expect(compile).toContain("--no-compile-autoload-bunfig");
    expect(compile).toContain("--no-compile-autoload-dotenv");
    expect(compile).toContain("--target=bun-windows-x64");
    expect(compile.at(-1)).toBe(join("/s", "kivobotd-x86_64-pc-windows-msvc.exe"));
    expect(steps.after[0]?.argv.slice(0, 6)).toEqual([
      "bun",
      "x",
      "tauri",
      "build",
      "--bundles",
      "nsis,msi",
    ]);
  });

  test("the ICO holds the 256 px PNG after a 22-byte header", () => {
    const png = new Uint8Array(
      readFileSync(join(import.meta.dir, "..", "src-tauri", "icons", "128x128@2x.png")),
    );
    const ico = icoFromPng(png);
    const view = new DataView(ico.buffer);
    expect(view.getUint16(2, true)).toBe(1);
    expect(view.getUint16(4, true)).toBe(1);
    expect(ico[6]).toBe(0); // 256 px
    expect(ico[7]).toBe(0);
    expect(view.getUint32(14, true)).toBe(png.length);
    expect(view.getUint32(18, true)).toBe(22);
    expect(ico.subarray(22)).toEqual(png);
    const big = new Uint8Array(
      readFileSync(join(import.meta.dir, "..", "src-tauri", "icons", "icon.png")),
    );
    expect(() => icoFromPng(big)).toThrow("256 px");
    expect(() => icoFromPng(new Uint8Array(30))).toThrow("PNG");
  });

  test("the Windows and Linux Tauri configs name their installers", () => {
    const dir = join(import.meta.dir, "..", "src-tauri");
    const windows = JSON.parse(readFileSync(join(dir, "tauri.windows.conf.json"), "utf8"));
    const linux = JSON.parse(readFileSync(join(dir, "tauri.linux.conf.json"), "utf8"));
    expect(windows.bundle.targets).toEqual(["nsis", "msi"]);
    expect(windows.bundle.icon).toContain("target/app-stage/icon.ico");
    expect(linux.bundle.targets).toEqual(["appimage", "deb"]);
  });
});
