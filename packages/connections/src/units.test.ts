import { describe, expect, test } from "bun:test";
import { examples } from "@kivobot/contracts/examples";
import { PRESET_IDS, PRESETS } from "@kivobot/engine-acp";
import { billingLabelFor } from "./billing";
import { BUILD_CATALOG } from "./catalog";
import { errorLine, START_ERROR_CODES, startErrorText } from "./errors";
import { INSTALL_STEPS } from "./install";
import { holdsIdentity, plainLine, redact, safeOrNull } from "./privacy";
import { compatKey, isTestedVersion, testedVersions } from "./tested-versions";

describe("tested versions", () => {
  test("the versions on this Mac at build time", () => {
    expect(testedVersions).toEqual({
      claude: ["2.1.328"],
      codex: ["0.170.0"],
      opencode: ["1.19.5"],
      cursor: [],
      grok: [],
      gemini: [],
      goose: [],
      qwen: [],
      kimi: [],
      copilot: [],
      kiro: [],
      antigravity: [],
      hermes: [],
      custom: [],
    });
    for (const id of PRESET_IDS) expect(testedVersions[id]).toEqual(PRESETS[id].testedVersions);
  });

  test("another major (or another 0.x minor) is untested; an untested preset is untested", () => {
    expect(compatKey("2.1.400")).toBe("2");
    expect(compatKey("0.170.1")).toBe("0.170");
    expect(isTestedVersion("claude", "2.1.400")).toBe(true);
    expect(isTestedVersion("claude", "3.0.0")).toBe(false);
    expect(isTestedVersion("claude", "1.9.0")).toBe(false);
    expect(isTestedVersion("opencode", "1.20.0")).toBe(true);
    expect(isTestedVersion("opencode", "2.0.0")).toBe(false);
    expect(isTestedVersion("codex", "0.170.9")).toBe(true);
    expect(isTestedVersion("codex", "0.171.0")).toBe(false);
    expect(isTestedVersion("cursor", "2026.1.1")).toBe(false);
    expect(isTestedVersion("claude", null)).toBe(false);
    expect(isTestedVersion("mock", "1.0.0")).toBe(true);
  });
});

describe("install steps", () => {
  test("every engine of the build has a command and a docs link", () => {
    for (const entry of BUILD_CATALOG) {
      const steps = INSTALL_STEPS[entry.id];
      expect(steps?.command.length).toBeGreaterThan(0);
      expect(steps?.docsUrl.startsWith("https://")).toBe(true);
    }
  });

  test("the ACP steps match the presets' own", () => {
    for (const id of PRESET_IDS) expect(INSTALL_STEPS[id]?.steps).toEqual(PRESETS[id].installSteps);
  });
});

describe("billingLabelFor", () => {
  const plan = { ...examples.connection };
  test("the connection's billing, or the model's own free or local tag", () => {
    expect(billingLabelFor(plan)).toEqual({
      kind: "plan",
      text: "Uses your Claude Code plan limits",
    });
    expect(billingLabelFor({ ...plan, billing: "unknown" }, { tags: ["free"] })).toEqual({
      kind: "free",
      text: "Free model. The provider may keep or train on prompts",
    });
    expect(billingLabelFor({ ...plan, billing: "unknown" }, { tags: ["local"] }).kind).toBe(
      "local",
    );
    expect(billingLabelFor({ ...plan, billing: "api_key" }, { tags: ["paid"] }).text).toBe(
      "Billed per token to your API key",
    );
    expect(billingLabelFor({ ...plan, billing: "unknown" }).text).toBe(
      "Check the provider for pricing",
    );
  });
});

describe("privacy", () => {
  test("emails, ids, and tokens are found and removed; paths and plain words pass", () => {
    for (const bad of [
      "a.person@example.co.uk",
      "Bearer abc.def",
      "sk-ant-api03-ABCDEFGH12345678",
      "eyJhbGciOiJIUzI1NiJ9.eyJzdWIiOiIxMjM0NTY3ODkwIn0.sig",
      "org-1234abcd",
      "123e4567-e89b-12d3-a456-426614174000",
      "a1b2c3d4e5f6a1b2c3d4e5f6a1b2c3d4e5f6",
    ]) {
      expect(holdsIdentity(`x ${bad} y`)).toBe(true);
      expect(redact(`x ${bad} y`)).not.toContain(bad);
    }
    for (const ok of [
      "/opt/homebrew/bin/claude",
      "/Users/someone/.local/share/fnm/node-versions/v22.11.0/installation/bin/codex",
      "Max",
      "ChatGPT plan",
      "2.1.328",
      "Codex did not answer in 15 seconds.",
    ]) {
      expect(holdsIdentity(ok)).toBe(false);
    }
    expect(safeOrNull("Pro")).toBe("Pro");
    expect(safeOrNull("me@example.com")).toBeNull();
    expect(plainLine("\u001b[31mred\u001b[0m\nline two")).toBe("red line two");
    expect(plainLine("x".repeat(300))).toHaveLength(200);
  });
});

describe("start errors", () => {
  test("each code has a plain sentence; other errors are cleaned", () => {
    for (const code of START_ERROR_CODES) {
      const text = startErrorText(code, "OpenCode");
      expect(text.startsWith("OpenCode ")).toBe(true);
      expect(errorLine({ code, message: "raw" }, "OpenCode")).toBe(text);
    }
    expect(errorLine(new Error("failed for me@example.com"), "Codex")).toBe("failed for [removed]");
    expect(errorLine(null, "Codex")).toBe("Codex reported an error.");
  });
});
