import { afterEach, describe, expect, test } from "bun:test";
import type { LiveEvent } from "@kivobot/contracts";
import { onLive } from "../client/live";
import { call } from "../client/rpc";
import type { KivoSocket } from "../client/socket";
import { useAppStore } from "../state/store";
import { emptyState } from "../state/types";
import { DEFAULT_FREE_MODEL, fixtureConnections } from "./connections";
import { installFixtures } from "./rpc";

const fakeSocket = {
  request: async (method: string) => {
    if (method === "connections.list") return { connections: [] };
    throw new Error(`not faked: ${method}`);
  },
} as unknown as KivoSocket;

let uninstall: (() => void) | null = null;
afterEach(() => {
  uninstall?.();
  uninstall = null;
});

describe("fixture providers behind the dev flag", () => {
  test("the five providers of this build, with Cursor and Grok Build not installed", () => {
    const list = fixtureConnections("default");
    expect(list.map((c) => c.label)).toEqual([
      "Claude Code",
      "Codex",
      "OpenCode",
      "Cursor",
      "Grok Build",
    ]);
    expect(list.filter((c) => c.state === "not_installed").map((c) => c.preset)).toEqual([
      "cursor",
      "grok",
    ]);
  });

  test("they go into the store and answer connections.* locally", async () => {
    useAppStore.setState({ ...emptyState(), ready: true });
    uninstall = installFixtures(fakeSocket, "default");
    expect(Object.keys(useAppStore.getState().connections).sort()).toEqual([
      "claude",
      "codex",
      "cursor",
      "grok",
      "opencode",
    ]);
    const { models } = await call("connections.models", { connectionId: "opencode" });
    expect(models.find((m) => m.isDefault)?.id).toBe(DEFAULT_FREE_MODEL);
    expect(models.every((m) => m.tags.length > 0)).toBe(true);

    const starred = await call("connections.setModelPrefs", {
      connectionId: "opencode",
      modelId: "opencode/glm-5-free",
      favorite: true,
    });
    expect(starred.models.find((m) => m.id === "opencode/glm-5-free")?.favorite).toBe(true);
    const again = await call("connections.models", { connectionId: "opencode" });
    expect(again.models.find((m) => m.id === "opencode/glm-5-free")?.favorite).toBe(true);

    await call("connections.update", { id: "claude", enabled: false });
    expect(useAppStore.getState().connections.claude?.enabled).toBe(false);
  });

  test("the sign-in terminal streams, takes Enter, exits 0, and the row turns ready", async () => {
    useAppStore.setState({ ...emptyState(), ready: true });
    uninstall = installFixtures(fakeSocket, "default");
    const seen: LiveEvent[] = [];
    const off = onLive((e) => seen.push(e));
    const { terminalId } = await call("connections.signIn", { connectionId: "codex" });
    await Bun.sleep(1200);
    expect(seen.some((e) => e.type === "terminal.data" && e.data.includes("codex login"))).toBe(
      true,
    );
    await call("terminal.input", { terminalId, data: "\r" });
    await Bun.sleep(400);
    off();
    expect(seen.at(-1)).toEqual({ type: "terminal.exit", terminalId, code: 0 });
    expect(useAppStore.getState().connections.codex?.state).toBe("connected");
  });

  test("a resync puts the fixture rows back", () => {
    useAppStore.setState({ ...emptyState(), ready: true });
    uninstall = installFixtures(fakeSocket, "states");
    useAppStore.setState({ connections: {} });
    expect(useAppStore.getState().connections.codex?.state).toBe("error");
  });
});
