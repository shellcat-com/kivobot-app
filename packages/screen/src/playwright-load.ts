import { resourcePath } from "@kivobot/engine-kit/app-bundle";
import type { BrowserType } from "playwright-core";

// playwright-core reads its own package.json and browsers.json from its folder when it starts.
// Bundled into the compiled daemon it would look in the folder it was built from, so the
// self-contained app (M3, T53) ships the package in its resources and loads it from there.
// app:build leaves it out of the compiled daemon (`--external playwright-core`).

let loaded: Promise<BrowserType> | null = null;

/** Playwright's Chromium launcher, loaded on first use. */
export function loadChromium(): Promise<BrowserType> {
  if (loaded === null) {
    const shipped = resourcePath("playwright-core", "index.js");
    loaded = (shipped === null ? import("playwright-core") : import(shipped)).then(
      (mod: { chromium?: BrowserType; default?: { chromium: BrowserType } }) => {
        const chromium = mod.chromium ?? mod.default?.chromium;
        if (!chromium) throw new Error("Playwright did not load.");
        return chromium;
      },
    );
    // A failed load can be tried again.
    loaded.catch(() => {
      loaded = null;
    });
  }
  return loaded;
}
