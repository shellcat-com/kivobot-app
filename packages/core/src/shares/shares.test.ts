import { describe, expect, test } from "bun:test";
import type { AppEvent } from "@kivobot/contracts";
import { FakeClock } from "../clock";
import { ScriptedAdapter } from "../runs";
import { harness } from "../runs/test-harness";
import { testRuntime } from "../testing";
import { MENTION_GRANT_MS, sharesOf } from ".";

// Share grants (master plan 4.18) on a fake clock.

const HOUR = 3_600_000;

function setup() {
  const h = harness();
  const shares = sharesOf(h.runtime);
  shares.start();
  const scout = h.newBot("Scout");
  const other = h.newBot("Other");
  return { h, s: shares.service, scout, other, stop: () => shares.stop() };
}

const shareEvents = (events: AppEvent[]) =>
  events.filter(
    (e): e is Extract<AppEvent, { type: "share.updated" }> => e.type === "share.updated",
  );

describe("share grants (master plan 4.18)", () => {
  test("a grant lets one bot read one chat until its time, then ends by itself", () => {
    const { h, s, scout, other, stop } = setup();
    expect(s.canRead(h.bot.id, scout.id)).toBe(false);
    const grant = s.grant(h.bot.id, scout.id, "handoff", h.clock.now() + HOUR);
    expect(grant).toMatchObject({
      readerBotId: h.bot.id,
      sourceBotId: scout.id,
      reason: "handoff",
    });
    expect(shareEvents(h.events)).toEqual([{ type: "share.updated", grant, ended: false }]);

    expect(s.canRead(h.bot.id, scout.id)).toBe(true);
    // One chat only, and one way only.
    expect(s.canRead(h.bot.id, other.id)).toBe(false);
    expect(s.canRead(scout.id, h.bot.id)).toBe(false);
    expect(s.list(h.bot.id)).toEqual([grant]);
    expect(s.list(scout.id)).toEqual([grant]);
    expect(s.list(other.id)).toEqual([]);

    h.clock.advance(HOUR);
    expect(s.canRead(h.bot.id, scout.id)).toBe(false);
    expect(s.list(h.bot.id)).toEqual([]);
    expect(shareEvents(h.events).at(-1)).toEqual({ type: "share.updated", grant, ended: true });
    expect(h.store.shareGrants.get(grant.id)?.endedAt).toBe(grant.expiresAt);
    stop();
  });

  test("revoke ends a grant at once, and a second revoke does nothing", () => {
    const { h, s, scout, stop } = setup();
    const grant = s.grant(h.bot.id, scout.id, "mention", h.clock.now() + HOUR);
    s.revoke(grant.id);
    expect(s.canRead(h.bot.id, scout.id)).toBe(false);
    expect(shareEvents(h.events).map((e) => e.ended)).toEqual([false, true]);
    s.revoke(grant.id);
    h.clock.advance(2 * HOUR);
    expect(shareEvents(h.events)).toHaveLength(2);
    expect(() => s.revoke("missing")).toThrow("That share was not found.");
    stop();
  });

  test("a second grant on the same chat for the same reason extends the first", () => {
    const { h, s, scout, stop } = setup();
    const first = s.grant(h.bot.id, scout.id, "mention", h.clock.now() + HOUR);
    const second = s.grant(h.bot.id, scout.id, "mention", h.clock.now() + 3 * HOUR);
    expect(second.id).toBe(first.id);
    expect(second.expiresAt).toBe(new Date(h.clock.now() + 3 * HOUR).toISOString());
    expect(s.list(h.bot.id)).toHaveLength(1);
    h.clock.advance(2 * HOUR);
    expect(s.canRead(h.bot.id, scout.id)).toBe(true);
    h.clock.advance(HOUR);
    expect(s.canRead(h.bot.id, scout.id)).toBe(false);
    stop();
  });

  test("a bot cannot be granted its own chat, and the end must be in the future", () => {
    const { h, s, scout, stop } = setup();
    expect(() => s.grant(h.bot.id, h.bot.id, "mention", h.clock.now() + HOUR)).toThrow();
    expect(() => s.grant(h.bot.id, scout.id, "mention", h.clock.now())).toThrow();
    expect(s.canRead(h.bot.id, h.bot.id)).toBe(false);
    stop();
  });

  test("a mention grants 24 hours on each mentioned bot and adds one line to that run's context", async () => {
    const { h, s, scout, other, stop } = setup();
    const { run } = h.send("Look at what @Scout and @Other found");
    const grants = s.mention(run, [scout.id, other.id, scout.id, h.bot.id, "unknown"]);
    expect(grants.map((g) => g.sourceBotId)).toEqual([scout.id, other.id]);
    for (const g of grants) {
      expect(g.reason).toBe("mention");
      expect(g.expiresAt).toBe(new Date(h.clock.now() + MENTION_GRANT_MS).toISOString());
    }
    await h.until(() => h.engine.sessions.some((x) => x.turns.length > 0), "the turn");
    const context = h.engine.last().turns[0]?.context ?? "";
    expect(context).toContain(
      "The user pointed you at Scout and Other with @ in this message. You may read those bots' chats with chat_read for the next 24 hours.",
    );
    expect(context.match(/pointed you at/g)).toHaveLength(1);

    // A later message without mentions has no such line.
    h.engine.last().end();
    await h.until(() => h.status(run.id) === "completed");
    const next = h.send("Thanks").run;
    await h.until(() => h.engine.last().turns.length === 2, "the second turn");
    expect(h.engine.last().turns[1]?.context).not.toContain("pointed you at");
    h.engine.last().end();
    await h.until(() => h.status(next.id) === "completed");

    h.clock.advance(MENTION_GRANT_MS);
    expect(s.canRead(h.bot.id, scout.id)).toBe(false);
    stop();
  });

  test("after a restart, a grant whose time passed ends, and the rest still end on time", async () => {
    const { h, s, scout, other, stop } = setup();
    const short = s.grant(h.bot.id, scout.id, "handoff", h.clock.now() + HOUR);
    const long = s.grant(h.bot.id, other.id, "handoff", h.clock.now() + 5 * HOUR);
    stop();
    await h.runtime.stop();

    const clock = new FakeClock(h.clock.now() + 2 * HOUR);
    const t = testRuntime({
      store: h.store,
      clock,
      adapters: { "mock-a": new ScriptedAdapter(), "mock-b": new ScriptedAdapter() },
    });
    const events: AppEvent[] = [];
    t.runtime.hub.subscribe({ event: (_seq, e) => events.push(e) });
    const shares = sharesOf(t.runtime);
    t.runtime.start();
    shares.start();
    expect(shareEvents(events).map((e) => [e.grant.id, e.ended])).toEqual([[short.id, true]]);
    expect(shares.service.canRead(h.bot.id, scout.id)).toBe(false);
    expect(shares.service.canRead(h.bot.id, other.id)).toBe(true);
    clock.advance(3 * HOUR);
    expect(shares.service.canRead(h.bot.id, other.id)).toBe(false);
    expect(shareEvents(events).at(-1)).toMatchObject({ grant: { id: long.id }, ended: true });
    shares.stop();
    await t.runtime.stop();
  });
});
