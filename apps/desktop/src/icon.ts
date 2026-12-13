// Renders icon/kivobot-icon.svg to a 1024 px PNG with a clear background, then makes the
// icon set the app needs with `tauri icon`. Run it after changing the drawing:
//   bun run apps/desktop/src/icon.ts

import { existsSync, readdirSync, readFileSync, rmSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";
import { chromium } from "@playwright/test";

const desktop = join(import.meta.dir, "..");
const svgPath = join(desktop, "icon", "kivobot-icon.svg");
const pngPath = join(desktop, "icon", "kivobot-icon-1024.png");
const iconsDir = join(desktop, "src-tauri", "icons");
/** The icon files tauri.conf.json lists. `tauri icon` makes others; those are removed. */
const KEEP = new Set(["32x32.png", "128x128.png", "128x128@2x.png", "icon.icns", "icon.png"]);

// The Chromium already cached on this Mac (as in playwright.config.ts). Nothing is downloaded.
const CACHED_CHROMIUM = join(
  homedir(),
  "Library/Caches/ms-playwright/chromium_headless_shell-1248",
  "chrome-headless-shell-mac-arm64/chrome-headless-shell",
);
const executablePath =
  process.env.KIVO_CHROMIUM ?? (existsSync(CACHED_CHROMIUM) ? CACHED_CHROMIUM : undefined);

const browser = await chromium.launch(executablePath ? { executablePath } : {});
try {
  const page = await browser.newPage({ viewport: { width: 1024, height: 1024 } });
  const svg = readFileSync(svgPath, "utf8");
  await page.setContent(`<html><body style="margin:0;background:transparent">${svg}</body></html>`);
  await page.locator("svg").screenshot({ path: pngPath, omitBackground: true });
} finally {
  await browser.close();
}

const proc = Bun.spawn(["bunx", "tauri", "icon", pngPath, "--output", iconsDir], {
  cwd: desktop,
  stdout: "inherit",
  stderr: "inherit",
});
if ((await proc.exited) !== 0) throw new Error("tauri icon failed");
for (const name of readdirSync(iconsDir)) {
  if (!KEEP.has(name)) rmSync(join(iconsDir, name), { recursive: true, force: true });
}
console.log(`Icon: ${pngPath}\nIcon set: ${iconsDir}`);
