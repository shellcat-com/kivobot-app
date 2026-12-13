import { beforeEach, describe, expect, test } from "bun:test";
import type { Connection } from "@kivobot/contracts";
import { examples } from "@kivobot/contracts/examples";
import { renderToStaticMarkup } from "react-dom/server";
import { useAppStore } from "../../hooks";
import { emptyState } from "../../state/types";
import { BUILD_PRESETS, installInfo, joinArgs, NO_MCP_ISOLATION, splitArgs } from "./install";
import { ProviderDetail } from "./ProviderDetail";
import { isNewer, ProviderLaunchSettings, ProviderVersion } from "./ProviderLaunch";
import { providerSetupCommands } from "./register";
import { isUntested, providerOrder } from "./status";

// T40 in Providers: more agents, the version and update command, launch settings with
// variables shown by name only, and the free model setup in the palette.

const html = (node: React.ReactNode) => renderToStaticMarkup(node);

function acp(preset: string, over: Partial<Connection> = {}): Connection {
  return {
    ...examples.connection,
    id: preset,
    kind: "acp",
    preset,
    label: BUILD_PRESETS.find((p) => p.preset === preset)?.label ?? preset,
    planLabel: null,
    billing: "unknown",
    ...over,
  };
}

beforeEach(() => {
  useAppStore.setState({ ...emptyState(), connection: "open", ready: true });
});

describe("more agents", () => {
  test("every new agent is listed, has an install command and docs, and is untested", () => {
    for (const id of [
      "gemini",
      "goose",
      "qwen",
      "kimi",
      "copilot",
      "kiro",
      "antigravity",
      "hermes",
    ]) {
      expect(BUILD_PRESETS.some((p) => p.preset === id)).toBe(true);
      const info = installInfo({ kind: "acp", preset: id });
      expect(info.command).toBeTruthy();
      expect(info.docsUrl?.startsWith("https://")).toBe(true);
      expect(isUntested({ preset: id })).toBe(true);
    }
    expect(isUntested({ preset: "opencode" })).toBe(false);
    expect(isUntested({ preset: "custom" })).toBe(true);
  });

  test("the order puts the five of v1 first, then the new agents, then custom ones by name", () => {
    const rows = [
      acp("custom", { label: "Zed agent" }),
      acp("hermes"),
      acp("gemini"),
      acp("opencode"),
    ];
    expect([...rows].sort(providerOrder).map((c) => c.id)).toEqual([
      "opencode",
      "gemini",
      "hermes",
      "custom",
    ]);
  });

  test("an agent that cannot keep the user's MCP servers out says so; Gemini does not", () => {
    const kimi = html(
      <ProviderDetail connection={acp("kimi")} onRefresh={() => {}} refreshing={false} />,
    );
    expect(kimi).toContain("cannot keep Kimi Code from loading your own MCP servers");
    expect(kimi).toContain("Kimi Code documentation");
    const gemini = html(
      <ProviderDetail connection={acp("gemini")} onRefresh={() => {}} refreshing={false} />,
    );
    expect(gemini).not.toContain('data-testid="no-mcp-isolation"');
    expect(NO_MCP_ISOLATION).not.toContain("gemini");
    expect(NO_MCP_ISOLATION).toContain("custom");
    expect(NO_MCP_ISOLATION).toContain("goose");
  });
});

describe("version and update", () => {
  test("a newer version shows both numbers, a mark, and the Update button (T51)", () => {
    const out = html(
      <ProviderVersion
        connection={acp("opencode", {
          version: "1.19.5",
          latestVersion: "1.20.0",
          updateCommand: "npm install -g opencode-ai@latest",
        })}
      />,
    );
    expect(out).toContain("Installed: 1.19.5");
    expect(out).toContain("Newest: 1.20.0");
    expect(out).toContain("Update available");
    // T51: the copy-only command became a button that opens the Updates dialog at this row.
    expect(out).toContain('data-testid="provider-update"');
    expect(out).toContain("Updates run only when you click Update.");
    expect(out).not.toContain("KivoBot never updates programs itself");
  });

  test("the same version says Up to date and shows no Update button", () => {
    const out = html(
      <ProviderVersion
        connection={acp("opencode", {
          version: "1.20.0",
          latestVersion: "1.20.0",
          updateCommand: "npm install -g opencode-ai@latest",
        })}
      />,
    );
    expect(out).toContain("Up to date");
    expect(out).not.toContain("npm install");
    expect(out).not.toContain('data-testid="provider-update"');
  });

  test("an unknown newest version says so and still offers the Update button", () => {
    const out = html(
      <ProviderVersion
        connection={acp("kiro", { version: "2.0.0", updateCommand: "kiro-cli update" })}
      />,
    );
    expect(out).toContain("could not read the newest version");
    expect(out).toContain('data-testid="provider-update"');
  });

  test("a provider that is not installed has no version section", () => {
    expect(
      html(
        <ProviderVersion connection={acp("kiro", { state: "not_installed", binaryPath: null })} />,
      ),
    ).toBe("");
  });

  test("versions compare by number", () => {
    expect(isNewer("1.20.0", "1.19.5")).toBe(true);
    expect(isNewer("1.19.5", "1.19.5")).toBe(false);
    expect(isNewer("1.2.0", "1.2.0-beta")).toBe(true);
    expect(isNewer("0.9.9", "1.0.0")).toBe(false);
  });
});

describe("launch settings", () => {
  test("arguments split on spaces and keep quoted spaces, both ways", () => {
    expect(splitArgs('--profile "My work" -v')).toEqual(["--profile", "My work", "-v"]);
    expect(splitArgs("  ")).toEqual([]);
    expect(joinArgs(["--profile", "My work"])).toBe('--profile "My work"');
  });

  test("an ACP agent shows its arguments; the value field is a password field", () => {
    const out = html(
      <ProviderLaunchSettings
        connection={acp("gemini", { launchArgs: ["--debug"] })}
        disabled={false}
        onUpdate={async () => true}
      />,
    );
    expect(out).toContain("Launch arguments");
    expect(out).toContain('value="--debug"');
    expect(out).toContain('type="password"');
    expect(out).toContain("Keychain");
    expect(out).not.toContain("Working folder");
  });

  test("a custom agent also has a working folder; Claude Code gets variables only", () => {
    const custom = html(
      <ProviderLaunchSettings
        connection={acp("custom", { workingFolder: "/Users/dev/agent" })}
        disabled={false}
        onUpdate={async () => true}
      />,
    );
    expect(custom).toContain("Working folder");
    expect(custom).toContain('value="/Users/dev/agent"');
    const claude = html(
      <ProviderLaunchSettings
        connection={examples.connection}
        disabled={false}
        onUpdate={async () => true}
      />,
    );
    expect(claude).not.toContain("Launch arguments");
    expect(claude).toContain("Use variables to change how it runs");
  });
});

describe("the palette", () => {
  test("Set up a free model and Add a custom agent are commands", () => {
    const labels = providerSetupCommands().map((c) => c.label);
    expect(labels).toEqual(["Set up a free model", "Add a custom agent"]);
  });
});
