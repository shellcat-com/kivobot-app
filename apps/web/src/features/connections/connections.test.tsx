import { beforeEach, describe, expect, test } from "bun:test";
import { CONNECTION_STATES, type Connection, type ModelInfo } from "@kivobot/contracts";
import { examples } from "@kivobot/contracts/examples";
import { renderToStaticMarkup } from "react-dom/server";
import { fixtureConnections } from "../../fixtures/connections";
import { useAppStore } from "../../hooks";
import { emptyState } from "../../state/types";
import { InstallSteps } from "./InstallSteps";
import { filterModels, modelCounts } from "./models";
import { ProviderDetail } from "./ProviderDetail";
import { ProviderRow } from "./ProviderRow";
import { closeStep, phaseAfterCheck, phaseText } from "./SignInTerminalDialog";
import {
  bestReady,
  notReadyReason,
  providerOrder,
  redact,
  START_ERROR_CODES,
  startErrorText,
  statusLine,
  statusTone,
} from "./status";

const html = (node: React.ReactNode) => renderToStaticMarkup(node);

function conn(state: Connection["state"], over: Partial<Connection> = {}): Connection {
  return { ...examples.connection, state, ...over };
}

beforeEach(() => {
  useAppStore.setState({ ...emptyState(), connection: "open", ready: true });
});

describe("each connection state (master plan 5.2, Providers row)", () => {
  const expected: Record<Connection["state"], { line: string; tone: string }> = {
    checking: { line: "Checking", tone: "neutral" },
    connected: { line: "Signed in · Max", tone: "success" },
    needs_sign_in: { line: "Not signed in", tone: "danger" },
    not_installed: { line: "Not installed", tone: "neutral" },
    untested_version: { line: "Version 2.1.328 is untested", tone: "warning" },
    error: { line: "Not working", tone: "danger" },
  };

  for (const state of CONNECTION_STATES) {
    test(`${state}: the row shows its status in words and a mark`, () => {
      const c = conn(state);
      expect(statusLine(c, { short: true })).toBe(expected[state].line);
      expect(statusTone(c)).toBe(expected[state].tone as never);
      const out = html(
        <ProviderRow connection={c} selected={false} onSelect={() => {}} onToggle={() => {}} />,
      );
      expect(out).toContain(expected[state].line);
      expect(out).toContain(`data-state="${state}"`);
      expect(out).toContain('role="switch"');
      expect(out).toContain("Claude Code");
    });
  }

  test("connected: the detail shows the plan, the billing label, and models", () => {
    const out = html(
      <ProviderDetail connection={conn("connected")} onRefresh={() => {}} refreshing={false} />,
    );
    expect(out).toContain("Uses your Claude Code plan limits");
    expect(out).toContain("Models");
    expect(out).toContain("Loading models");
    expect(out).not.toContain("Open sign-in");
  });

  test("needs_sign_in: the detail offers Open sign-in and never an email", () => {
    const out = html(
      <ProviderDetail connection={conn("needs_sign_in")} onRefresh={() => {}} refreshing={false} />,
    );
    expect(out).toContain("Open sign-in");
    expect(out).toContain("Models show here once Claude Code is ready.");
    expect(out).not.toMatch(/@[a-z]+\./);
  });

  test("not_installed: the detail shows install steps with a copyable command and Refresh", () => {
    const out = html(
      <ProviderDetail
        connection={conn("not_installed", { version: null })}
        onRefresh={() => {}}
        refreshing={false}
      />,
    );
    expect(out).toContain('data-testid="install-steps"');
    expect(out).toContain("npm install -g @anthropic-ai/claude-code");
    expect(out).toContain("Copy command");
    expect(out).toContain("Refresh");
  });

  test("error: the detail explains the start error in plain words and offers Refresh", () => {
    const out = html(
      <ProviderDetail
        connection={conn("error", { error: "foreign_mcp" })}
        onRefresh={() => {}}
        refreshing={false}
      />,
    );
    expect(out).toContain("closed the session to keep this bot to its own tools");
    expect(out).toContain("Refresh");
  });

  test("untested_version and untested presets say so", () => {
    expect(
      html(
        <ProviderDetail
          connection={conn("untested_version")}
          onRefresh={() => {}}
          refreshing={false}
        />,
      ),
    ).toContain("It should still work");
    const cursor = fixtureConnections("default").find((c) => c.id === "cursor") as Connection;
    expect(
      html(<ProviderRow connection={cursor} selected onSelect={() => {}} onToggle={() => {}} />),
    ).toContain("Untested");
  });

  test("a provider without a known command still gets steps", () => {
    const grok = fixtureConnections("default").find((c) => c.id === "grok") as Connection;
    expect(html(<InstallSteps connection={grok} />)).toContain(
      "Install Grok Build with the steps on its website.",
    );
  });
});

describe("start errors (adapters' codes)", () => {
  test("every code has plain words that name the provider", () => {
    for (const code of START_ERROR_CODES) {
      const text = startErrorText(code, "Codex");
      expect(text, code).toContain("Codex");
      expect(text, code).not.toContain(code);
    }
    expect(startErrorText("something_else", "Codex")).toBeNull();
  });
});

describe("readiness and order", () => {
  test("a switched-off or unready provider says why it cannot be used", () => {
    expect(notReadyReason(conn("connected"))).toBeNull();
    expect(notReadyReason(conn("untested_version"))).toBeNull();
    expect(notReadyReason(conn("connected", { enabled: false }))).toBe("Switched off in Providers");
    expect(notReadyReason(conn("needs_sign_in"))).toBe("Not signed in");
    expect(notReadyReason(conn("not_installed"))).toBe("Not installed");
  });

  test("the best ready provider: Claude Code, then Codex, then OpenCode (J1)", () => {
    const list = fixtureConnections("default");
    expect(bestReady(list)?.id).toBe("claude");
    expect(bestReady(list.filter((c) => c.id !== "claude"))?.id).toBe("opencode");
    const codexReady = list.map((c) =>
      c.id === "codex" ? { ...c, state: "connected" as const } : c,
    );
    expect(bestReady(codexReady.filter((c) => c.id !== "claude"))?.id).toBe("codex");
    expect(bestReady(list.filter((c) => c.preset === "cursor"))).toBeNull();
    expect(
      [...list]
        .reverse()
        .sort(providerOrder)
        .map((c) => c.id),
    ).toEqual(["claude", "codex", "opencode", "cursor", "grok"]);
  });

  test("the fixtures cover all six states between the two scenarios", () => {
    const states = new Set(
      [...fixtureConnections("default"), ...fixtureConnections("states")].map((c) => c.state),
    );
    expect([...states].sort()).toEqual([...CONNECTION_STATES].sort());
  });
});

describe("models", () => {
  const m = (id: string, over: Partial<ModelInfo> = {}): ModelInfo => ({
    ...examples.modelInfo,
    id,
    label: id,
    favorite: false,
    ...over,
  });
  test("counts and filter", () => {
    const list = [m("a", { favorite: true }), m("b", { tags: ["free"] }), m("c")];
    expect(modelCounts(list)).toEqual({ total: 3, favorites: 1 });
    expect(filterModels(list, "free").map((x) => x.id)).toEqual(["b"]);
    expect(filterModels(list, "  ").length).toBe(3);
  });
});

describe("provider text is cleaned before it is shown", () => {
  test("an email address or a token never reaches the screen", () => {
    expect(redact("Max (sam@example.com)")).toBe("Max");
    expect(redact("Pro - sam.lee+work@mail.example.co.uk")).toBe("Pro");
    expect(redact("401 for key sk-ant-api03-abcDEF123456 at login")).toBe("401 for key at login");
    expect(redact("Bearer abc.def.ghi was refused")).toBe("was refused");
    expect(redact("bad session 9f8e7d6c5b4a39281706f5e4d3c2b1a0 found")).toBe("bad session found");
    expect(redact("The engine closed before it answered.")).toBe(
      "The engine closed before it answered.",
    );
  });

  test("the status line and the error use the cleaned text", () => {
    expect(statusLine(conn("connected", { planLabel: "Max · sam@example.com" }))).toBe(
      "Signed in · Max",
    );
    expect(statusLine(conn("connected", { planLabel: "sam@example.com" }))).toBe("Signed in");
    const failed = conn("error", { error: "Could not sign in sam@example.com" });
    expect(statusLine(failed)).toBe("Could not sign in");
    expect(notReadyReason(failed)).toBe("Could not sign in");
    expect(statusLine(conn("error", { error: "sam@example.com" }))).toBe("Not working");
  });
});

describe("sign-in terminal phases (master plan 5.2)", () => {
  test("exit code 0 is success only when the provider is ready after the check", () => {
    expect(phaseAfterCheck(conn("connected"))).toEqual({ kind: "signedIn" });
    expect(phaseAfterCheck(conn("untested_version"))).toEqual({ kind: "signedIn" });
    const still = phaseAfterCheck(conn("needs_sign_in"));
    expect(still).toEqual({ kind: "notReady", state: "Not signed in" });
    expect(phaseText(still, "Codex")).toBe("Codex is not ready yet. Status: Not signed in");
    expect(phaseAfterCheck(conn("connected", { enabled: false })).kind).toBe("notReady");
    expect(phaseAfterCheck(undefined).kind).toBe("notReady");
  });

  test("the close button asks once while the sign-in runs", () => {
    expect(closeStep({ kind: "running" }, false)).toBe("ask");
    expect(closeStep({ kind: "starting" }, false)).toBe("ask");
    expect(closeStep({ kind: "running" }, true)).toBe("close");
    expect(closeStep({ kind: "exited", code: 1 }, false)).toBe("close");
    expect(closeStep({ kind: "signedIn" }, false)).toBe("close");
  });

  test("each phase has words", () => {
    expect(phaseText({ kind: "starting" }, "Codex")).toBe("Starting Codex's sign-in");
    expect(phaseText({ kind: "signedIn" }, "Codex")).toBe("Signed in to Codex");
    expect(phaseText({ kind: "exited", code: 1 }, "Codex")).toBe(
      "Sign-in stopped with code 1. Try again.",
    );
  });
});
