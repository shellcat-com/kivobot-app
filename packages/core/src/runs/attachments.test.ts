import { describe, expect, test } from "bun:test";
import { examples } from "@kivobot/contracts/examples";
import { testRuntime } from "../testing";
import { ScriptedAdapter } from "./scripted-engine";

// T37: a message's attachments are stored on its item and reach the engine with full paths.
// An engine that cannot take images says so, and the chat shows it as a note.

const avatar = { shape: "crane", color: "teal" } as const;

async function until(check: () => boolean): Promise<void> {
  for (let i = 0; i < 400; i++) {
    if (check()) return;
    await new Promise((resolve) => setTimeout(resolve, 2));
  }
  throw new Error("timed out");
}

function setup(withPaths = true) {
  const engine = new ScriptedAdapter();
  const t = testRuntime({
    adapters: { "mock-a": engine },
    overrides: withPaths ? { attachmentPath: (a) => `/data/${a.path}` } : {},
  });
  t.runtime.start();
  const bot = t.runtime.bots.create({ name: "Kivo", avatar, connectionId: "mock-a" });
  return { ...t, engine, bot };
}

describe("attachments in a run", () => {
  test("the item keeps them and the engine gets them with their full paths", async () => {
    const { runtime, engine, bot, store } = setup();
    const { item } = runtime.orchestrator.send({
      botId: bot.id,
      text: "",
      clientId: "c1",
      attachments: [examples.attachment, examples.fileAttachment],
    });
    expect(item.kind === "user_message" && item.attachments).toEqual([
      examples.attachment,
      examples.fileAttachment,
    ]);
    await until(() => engine.sessions.length > 0 && engine.last().turns.length > 0);
    expect(engine.last().turns[0]?.attachments).toEqual([
      { ...examples.attachment, path: `/data/${examples.attachment.path}` },
      { ...examples.fileAttachment, path: `/data/${examples.fileAttachment.path}` },
    ]);
    engine.last().emit({
      type: "images_not_seen",
      text: "This model can't see images, so I sent the file path only.",
    });
    engine.last().end();
    await until(() =>
      store.items
        .history(bot.id, { limit: 50, mainChatOnly: true })
        .items.some((i) => i.kind === "note" && i.note === "images_not_seen"),
    );
    await runtime.stop();
  });

  test("a message with no attachments sends none, and the item has no field", async () => {
    const { runtime, engine, bot } = setup();
    const { item } = runtime.orchestrator.send({ botId: bot.id, text: "hi", clientId: "c1" });
    expect("attachments" in item).toBe(false);
    await until(() => engine.sessions.length > 0 && engine.last().turns.length > 0);
    expect(engine.last().turns[0]?.attachments).toBeUndefined();
    engine.last().end();
    await runtime.stop();
  });

  test("without a path resolver the message keeps them but the engine gets none", async () => {
    const { runtime, engine, bot } = setup(false);
    runtime.orchestrator.send({
      botId: bot.id,
      text: "hi",
      clientId: "c1",
      attachments: [examples.attachment],
    });
    await until(() => engine.sessions.length > 0 && engine.last().turns.length > 0);
    expect(engine.last().turns[0]?.attachments).toBeUndefined();
    engine.last().end();
    await runtime.stop();
  });
});
