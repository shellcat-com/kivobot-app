// The approval card for changing or deleting a Calendar event (T44 review): the bot's
// apps_use call, the real gateway, and the Calendar provider on a fake EventKit helper. The
// card names the event's real title and says whether it reaches one repeat or every repeat.

import { afterEach, describe, expect, test } from "bun:test";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { AppGateway } from "@kivobot/app-gateway";
import { memorySecretStore } from "@kivobot/app-gateway/testing";
import { MAC_APPS, type MacApp, MacAppProvider } from "@kivobot/app-mac";
import { EventKitAppProvider } from "@kivobot/app-mac/eventkit";
import { fakeEventKit, fakeRunner } from "@kivobot/app-mac/testing";
import { TOOL_GROUPS, type ToolContext, type ToolGroup } from "@kivobot/bot-tools";
import type { Bot } from "@kivobot/contracts";
import { attachAppsPort } from "@kivobot/core/app-policy";
import { FakeClock } from "@kivobot/core/clock";
import { createTeamBus, type TeamBus } from "@kivobot/core/team";
import { testRuntime } from "@kivobot/core/testing";

const calendar = MAC_APPS.find((a) => a.id === "calendar") as MacApp;
const appTools = TOOL_GROUPS.find((g) => g.name === "apps") as ToolGroup;
const avatar = { shape: "crane", color: "teal" } as const;

async function until(check: () => boolean, label: string, ms = 5_000): Promise<void> {
  const end = Date.now() + ms;
  while (!check()) {
    if (Date.now() > end) throw new Error(`timed out waiting for ${label}`);
    await Bun.sleep(5);
  }
}

const cleanups: Array<() => unknown> = [];
afterEach(async () => {
  for (const fn of cleanups.splice(0).reverse()) await fn();
});

async function setup(answerTitle: { title: string; repeats: boolean } | null) {
  const dir = mkdtempSync(join(tmpdir(), "kivobot-eventkit-card-"));
  cleanups.push(() => rmSync(dir, { recursive: true, force: true }));
  const clock = new FakeClock("2026-11-23T08:00:00.000Z");
  const { runtime, store } = testRuntime({ clock });
  runtime.start();
  const bus = createTeamBus(runtime, { dataDir: dir });
  bus.start();
  const gateway = new AppGateway({
    store,
    hub: runtime.hub,
    clock,
    log: runtime.log,
    settings: () => ({ oauthClientFileUrl: null }),
    secrets: memorySecretStore(),
    catalog: [
      {
        id: "calendar",
        name: "Calendar",
        kind: "mac",
        category: "calendar",
        summary: "Calendar on this Mac.",
        serverUrl: null,
        signIn: "mac",
        closed: null,
      },
    ],
  });
  gateway.start();
  cleanups.push(() => gateway.stop());
  const fake = fakeEventKit({
    answer: (call) => {
      if (call.op === "status" || call.op === "request_access") {
        return { result: { status: "granted" } };
      }
      if (call.op === "describe_event") {
        return answerTitle ? { result: answerTitle } : { problem: "No such event." };
      }
      return {
        result: {
          deleted: true,
          id: "E1",
          title: answerTitle?.title ?? "",
          span: call.input.span,
          occurrence: "2026-05-04T09:30:00-05:00",
        },
      };
    },
  });
  gateway.registerProvider(
    new EventKitAppProvider(calendar, {
      helper: fake.helper,
      entity: "event",
      fallback: new MacAppProvider(calendar, { runner: fakeRunner(), platform: "darwin" }),
      platform: "darwin",
    }),
  );
  await gateway.connect("calendar");
  attachAppsPort(runtime, gateway);
  const kivo = runtime.bots.create({ name: "Kivo", avatar, connectionId: "mock-a" });
  const { run } = runtime.orchestrator.send({
    botId: kivo.id,
    text: "/mock question",
    clientId: `c${Math.random()}`,
  });
  await until(() => store.runs.get(run.id)?.status === "waiting_user", "the bot to wait");
  const ctx: ToolContext = {
    token: { botId: kivo.id, sessionId: run.sessionId ?? "", scope: "bot" },
    bot: store.bots.get(kivo.id) as Bot,
    run: store.runs.get(run.id) ?? null,
    signal: new AbortController().signal,
    holdMs: undefined,
    services: { runtime, tokens: { lookup: () => null }, bus: bus as TeamBus },
  };
  const pending = () => store.approvals.listByStatus(["pending"]);
  /** Starts an apps_use call and returns it with the card it raised. */
  async function card(tool: string, args: Record<string, unknown>) {
    const use = appTools.tools.find((t) => t.name === "apps_use");
    if (!use) throw new Error("no apps_use");
    const before = pending().length;
    const result = Promise.resolve(
      use.run(use.input.parse({ app: "calendar", tool, arguments: args }) as never, ctx),
    );
    await until(() => pending().length > before, "the card");
    const found = pending().at(-1);
    if (!found) throw new Error("no card");
    return { result, card: found };
  }
  return { runtime, fake, card };
}

const ONE = { id: "E1", calendar: "Home", occurrence: "2026-05-04T09:30" };

describe("the card for a Calendar change", () => {
  test("only this one: the real title and the date, and nothing runs before Allow", async () => {
    const s = await setup({ title: "Stand-up", repeats: true });
    const { result, card } = await s.card("delete_event", ONE);
    expect(card.title).toBe(
      'Calendar: Delete "Stand-up" in "Home", only this one on Mon, May 4, 2026 at 9:30 AM.',
    );
    expect(s.fake.ops()).not.toContain("delete_event");
    await s.runtime.orchestrator.respondApproval(card.id, "allow_once");
    expect((await result).isError).toBe(false);
    expect(s.fake.calls.at(-1)).toMatchObject({ op: "delete_event", input: { span: "this" } });
  });

  test("every repeat says so", async () => {
    const s = await setup({ title: "Stand-up", repeats: true });
    const { card } = await s.card("delete_event", { ...ONE, span: "all" });
    expect(card.title).toBe('Calendar: Delete "Stand-up" in "Home", every repeat.');
    await s.runtime.orchestrator.respondApproval(card.id, "deny");
    expect(s.fake.ops()).not.toContain("delete_event");
  });

  test("when the lookup fails, the card still says which one", async () => {
    const s = await setup(null);
    const { card } = await s.card("change_event", { ...ONE, span: "all", title: "Daily sync" });
    expect(card.title).toBe(
      'Calendar: Change the event with id "E1" in "Home", every repeat: new title "Daily sync".',
    );
  });
});
