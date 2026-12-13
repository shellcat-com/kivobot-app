import { describe, expect, test } from "bun:test";
import type { HelperItem, NoteItem } from "@kivobot/contracts";
import { MOCK_B, mockConnection } from "@kivobot/engine-kit/mock";
import { CoreError } from "../errors";
import { ScriptedAdapter, type ScriptedSession } from "../runs";
import { type Harness, harness } from "../runs/test-harness";
import { attachHelpers } from ".";
import { fakeHelperModels, testModel } from "./testing";

// T33: "Ask once" from the model picker. The next message goes to a one-off helper on the
// chosen model, and the bot stays on its own provider.

function setup() {
  const h = harness();
  const helpers = attachHelpers(h.runtime, { models: fakeHelperModels() });
  return { h, helpers };
}

async function helperSession(h: Harness): Promise<ScriptedSession> {
  let found: ScriptedSession | undefined;
  await h.until(() => {
    found = h.engineB.sessions.find((s) => s.turns.length > 0);
    return found !== undefined;
  }, "the helper session");
  return found as ScriptedSession;
}

describe("ask once", () => {
  test("the message goes to a helper on that model; the bot's engine never sees it", async () => {
    const { h, helpers } = setup();
    const { item, run } = await helpers.askOnce({
      botId: h.bot.id,
      text: "Write a haiku about rain",
      clientId: "c-1",
      connectionId: "mock-b",
      model: "mock-b-deep",
      effort: "high",
    });
    expect(item).toMatchObject({ kind: "user_message", text: "Write a haiku about rain" });
    expect(run).toMatchObject({
      trigger: "helper",
      parentRunId: item.runId,
      helper: { connectionId: "mock-b", model: "mock-b-deep", effort: "high", role: "do" },
    });
    const session = await helperSession(h);
    expect(session.turns[0]?.text).toBe("Write a haiku about rain");
    expect(session.ctx.model).toBe("mock-b-deep");
    session.emit({ type: "text_done", text: "Rain on the roof." });
    session.end();
    await h.runtime.orchestrator.whenEnded(run.id);
    await h.flush();

    const block = h.chat().find((i): i is HelperItem => i.kind === "helper");
    expect(block).toMatchObject({ status: "completed", resultPreview: "Rain on the roof." });
    expect(block?.aboutItemId).toBeNull();
    // The bot stays put and hears nothing: no session on Mock A, no reply run.
    expect(h.store.bots.get(h.bot.id)?.connectionId).toBe("mock-a");
    expect(h.engine.sessions).toHaveLength(0);
    expect(h.store.runs.listRecent({ limit: 50 }).filter((r) => r.trigger === "reply")).toEqual([]);
    expect(h.run(run.id).helper?.delivered).toBe(false);
    expect((await helpers.status(h.bot.id, [run.id])).isError).toBe(true);
    // The message's own run is not on the team board.
    expect(h.run(item.runId ?? "").endedAt).toBeNull();
    await h.runtime.stop();
  });

  test("the same client id returns the same message and helper", async () => {
    const { h, helpers } = setup();
    const input = { botId: h.bot.id, text: "Hi", clientId: "c-2", connectionId: "mock-b" };
    const first = await helpers.askOnce(input);
    const again = await helpers.askOnce(input);
    expect(again.item.id).toBe(first.item.id);
    expect(again.run.id).toBe(first.run.id);
    expect(h.chat().filter((i) => i.kind === "user_message")).toHaveLength(1);
    await h.runtime.stop();
  });

  test("follows the bot's mode and its Helpers switch", async () => {
    const { h, helpers } = setup();
    h.runtime.bots.update({ id: h.bot.id, permissionMode: "read_only" });
    const { run } = await helpers.askOnce({
      botId: h.bot.id,
      text: "Fix it",
      clientId: "c-3",
      connectionId: "mock-b",
    });
    expect(run.permissionMode).toBe("read_only");
    expect(run.helper?.mayChangeFiles).toBe(false);
    h.runtime.bots.update({ id: h.bot.id, helpersAllowed: false });
    await expect(
      helpers.askOnce({ botId: h.bot.id, text: "x", clientId: "c-4", connectionId: "mock-b" }),
    ).rejects.toThrow("Helpers are switched off");
    await expect(
      helpers.askOnce({ botId: h.bot.id, text: "x", clientId: "c-5", connectionId: "mock-c" }),
    ).rejects.toThrow();
    await h.runtime.stop();
  });

  test("while the bot works, it runs Read only with a note, and Stop on the bot ends it (review item 2)", async () => {
    const { h, helpers } = setup();
    const { run: botRun } = h.send("busy");
    await h.until(() => h.status(botRun.id) === "running", "the bot's run");
    const { run } = await helpers.askOnce({
      botId: h.bot.id,
      text: "Change the readme",
      clientId: "c-busy",
      connectionId: "mock-b",
    });
    expect(run.permissionMode).toBe("read_only");
    expect(run.helper?.mayChangeFiles).toBe(false);
    const note = h
      .chat()
      .find((i): i is NoteItem => i.kind === "note" && i.note === "helper_read_only");
    expect(note?.text).toContain("answers Read only this time");
    await helperSession(h);
    expect(helpers.stopOnce(h.bot.id)).toBe(1);
    await h.runtime.orchestrator.whenEnded(run.id);
    expect(h.run(run.id).status).toBe("cancelled");
    await h.runtime.stop();
  });

  test("if the helper cannot start, the message is not kept and a retry works (review item 6)", async () => {
    const { h, helpers } = setup();
    const orchestrator = h.runtime.orchestrator;
    const real = orchestrator.startRun.bind(orchestrator);
    orchestrator.startRun = () => {
      throw new CoreError("invalid", "Refused for the test.");
    };
    const input = { botId: h.bot.id, text: "Hi", clientId: "c-6", connectionId: "mock-b" };
    await expect(helpers.askOnce(input)).rejects.toThrow("Refused for the test.");
    await h.flush();
    expect(h.chat().filter((i) => i.kind === "user_message")).toHaveLength(0);
    expect(h.store.runs.findByClientId(h.bot.id, "c-6")).toBeNull();
    orchestrator.startRun = real;
    const { run } = await helpers.askOnce(input);
    expect(run.trigger).toBe("helper");
    expect(h.chat().filter((i) => i.kind === "user_message")).toHaveLength(1);
    await h.runtime.stop();
  });

  test("a client id already used for another model is refused (review item 7)", async () => {
    const { h, helpers } = setup();
    const input = { botId: h.bot.id, text: "Hi", clientId: "c-7", connectionId: "mock-b" };
    await helpers.askOnce({ ...input, model: "mock-b-quick" });
    await expect(helpers.askOnce({ ...input, model: "mock-b-deep" })).rejects.toThrow(
      "already went to another model",
    );
    await expect(helpers.askOnce({ ...input, connectionId: "mock-a" })).rejects.toThrow(
      "already went to another model",
    );
    await h.runtime.stop();
  });

  test("a provider billed per token needs the cost allowed first (review item 8)", async () => {
    const paid = new ScriptedAdapter();
    const h = harness({ extra: { paid } });
    h.store.connections.upsert({
      ...mockConnection(MOCK_B, new Date(h.clock.now()).toISOString()),
      id: "paid",
      label: "Paid Cloud",
      billing: "api_key",
    });
    const helpers = attachHelpers(h.runtime, {
      models: fakeHelperModels({ paid: [testModel("paid-large", { isDefault: true })] }),
    });
    const input = { botId: h.bot.id, text: "Hi", clientId: "c-8", connectionId: "paid" };
    await expect(helpers.askOnce(input)).rejects.toThrow("billed per token");
    await h.flush();
    expect(h.chat()).toHaveLength(0);
    const { run } = await helpers.askOnce({ ...input, costAllowed: true });
    expect(run.helper?.connectionId).toBe("paid");
    await h.runtime.stop();
  });
});
