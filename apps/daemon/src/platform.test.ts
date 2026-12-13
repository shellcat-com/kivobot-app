import { describe, expect, test } from "bun:test";
import { CATALOG } from "@kivobot/app-gateway";
import { defaultDataDir } from "@kivobot/engine-kit/platform";
import { configFromEnv } from "./config";
import { keychainService, systemCatalog } from "./rpc/apps";

// The daemon's system-specific choices (T55), with the system passed in where it matters.

describe("the daemon on each system", () => {
  test("off a Mac the catalogue has no This Mac apps; on a Mac it is the whole catalogue", () => {
    expect(systemCatalog("mac")).toBe(CATALOG);
    for (const system of ["windows", "linux"] as const) {
      const apps = systemCatalog(system);
      expect(apps.some((app) => app.kind === "mac")).toBe(false);
      expect(apps.length).toBe(CATALOG.filter((app) => app.kind !== "mac").length);
      expect(apps.length).toBeGreaterThan(0);
    }
  });

  test("the default data folder is the platform's, and the usual folder keeps the plain service", () => {
    const config = configFromEnv({}, false);
    expect(config.dataDir).toBe(defaultDataDir());
    expect(keychainService(defaultDataDir())).toBe("KivoBot");
    expect(keychainService("/tmp/elsewhere")).toBe("KivoBot (/tmp/elsewhere)");
  });
});
