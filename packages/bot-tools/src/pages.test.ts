import { describe, expect, test } from "bun:test";
import { createHash } from "node:crypto";
import type { Bot } from "@kivobot/contracts";
import { attachPages, type PageFiles, type PageRecord } from "@kivobot/core/pages";
import type { RunRecord } from "@kivobot/core/ports";
import type { TeamBus } from "@kivobot/core/team";
import { testRuntime } from "@kivobot/core/testing";
import { pageTools } from "./tools/pages";
import type { ToolContext } from "./tools/types";

// page_share (M2, T50): the tool's words for a new page, a new version, an unchanged file, and
// a refusal. The rules themselves are tested in @kivobot/core/pages.

function memoryFiles(live: Map<string, string>): PageFiles {
  const manifests = new Map<string, PageRecord[]>();
  const sha = (s: string) => createHash("sha256").update(s).digest("hex");
  return {
    locate(workspace, path) {
      if (path.startsWith("/") || path.includes("..")) return { ok: false, problem: "outside" };
      const data = live.get(path);
      if (data === undefined) return { ok: false, problem: "missing" };
      return { ok: true, rel: path, full: `${workspace}/${path}`, bytes: data.length, mtimeMs: 1 };
    },
    stat: (workspace, rel) => {
      const data = live.get(rel);
      return data === undefined
        ? null
        : { workspace, rel, full: `${workspace}/${rel}`, bytes: data.length, mtimeMs: 1 };
    },
    sha256: (file) => sha(live.get(file.rel) ?? ""),
    others: () => ({ signature: "", bytes: 0 }),
    saveVersion: (_b, _p, _v, _e, file) => {
      const data = live.get(file.rel) ?? "";
      return { bytes: data.length, sha256: sha(data), others: { signature: "", bytes: 0 } };
    },
    deleteVersion: () => {},
    versionPath: (botId, pageId, version, ext) => `/data/${botId}/${pageId}/v${version}.${ext}`,
    load: (botId) => manifests.get(botId) ?? [],
    save: (botId, records) => void manifests.set(botId, [...records]),
    removeBot: (botId) => void manifests.delete(botId),
    folderLabel: () => "~/KivoBot/kivo",
  };
}

function setup() {
  const { runtime } = testRuntime();
  const live = new Map<string, string>();
  attachPages(runtime, memoryFiles(live));
  const bot = runtime.bots.create({
    name: "Kivo",
    avatar: { shape: "crane", color: "teal" },
    connectionId: "mock-a",
  });
  const ctx = (b: Bot, run: RunRecord | null = null): ToolContext => ({
    token: { botId: b.id, sessionId: "s1", scope: "bot" },
    bot: b,
    run,
    signal: new AbortController().signal,
    holdMs: undefined,
    services: { runtime, tokens: { lookup: () => null }, bus: {} as TeamBus },
  });
  const share = async (args: Record<string, unknown>) => {
    const tool = pageTools.tools[0];
    if (!tool) throw new Error("no tool");
    return tool.run(tool.input.parse(args) as never, ctx(bot));
  };
  return { runtime, bot, live, share };
}

describe("page_share", () => {
  test("one tool with a strict input and the description in our words", () => {
    const tool = pageTools.tools[0];
    expect(pageTools.tools.map((t) => t.name)).toEqual(["page_share"]);
    expect(tool?.input.safeParse({ path: "a.md", title: "A", summary: "B", x: 1 }).success).toBe(
      false,
    );
    expect(
      tool?.input.safeParse({ path: "a.md", title: "x".repeat(81), summary: "B" }).success,
    ).toBe(false);
    expect(tool?.description).toContain("Use it for anything longer than about 15 lines");
    expect(tool?.description).toContain("HTML pages cannot load anything from the internet");
  });

  test("shares, updates, and says when nothing changed", async () => {
    const s = setup();
    s.live.set("plan.md", "one");
    const first = await s.share({ path: "plan.md", title: "Plan", summary: "The plan." });
    expect(first).toEqual({
      text: 'Shared "Plan" as a page (version 1). The user sees a card in chat.',
      isError: false,
    });
    const same = await s.share({ path: "plan.md", title: "Plan", summary: "The plan." });
    expect(same.text).toContain("has not changed since");
    s.live.set("plan.md", "two");
    const again = await s.share({ path: "plan.md", title: "Plan", summary: "The plan." });
    expect(again).toEqual({ text: 'Updated "Plan" (version 2).', isError: false });
  });

  test("a refusal is an error with the next step", async () => {
    const s = setup();
    const out = await s.share({ path: "../x.md", title: "X", summary: "Y" });
    expect(out).toEqual({
      text: "That file is outside your folder. Save it inside ~/KivoBot/kivo and share it again.",
      isError: true,
    });
  });
});
