import { describe, expect, test } from "bun:test";
import type { AppEvent } from "@kivobot/contracts";
import { examples } from "@kivobot/contracts/examples";
import { FakeClock } from "../clock";
import { silentLogger } from "../ports";
import { createMemoryStore } from "../testing";
import { EventHub, MAX_REPLAY } from ".";

const notice = (text: string): AppEvent => ({ type: "notice", level: "info", text });

describe("event hub", () => {
  test("listeners hear events only after the commit, in order, with live events after", () => {
    const store = createMemoryStore();
    const hub = new EventHub(store, new FakeClock(), silentLogger);
    const heard: string[] = [];
    hub.subscribe({
      event: (seq, e) => heard.push(`${seq}:${(e as { text: string }).text}`),
      live: (e) => heard.push(`live:${e.type}`),
    });
    hub.commit((emit) => {
      emit(notice("a"));
      hub.live({ type: "bot.activity", botId: "b", state: "thinking", activity: null });
      hub.commit((inner) => inner(notice("b")));
      expect(heard).toEqual([]);
    });
    expect(heard).toEqual(["1:a", "2:b", "live:bot.activity"]);
  });

  test("a throw stores nothing and sends nothing", () => {
    const store = createMemoryStore();
    const hub = new EventHub(store, new FakeClock(), silentLogger);
    const heard: number[] = [];
    hub.subscribe({ event: (seq) => heard.push(seq) });
    expect(() =>
      hub.commit((emit) => {
        emit(notice("a"));
        throw new Error("no");
      }),
    ).toThrow("no");
    expect(heard).toEqual([]);
    expect(store.events.since(0, 10)).toEqual([]);
  });

  test("an event that breaks the contract is refused, and extra fields are dropped", () => {
    const store = createMemoryStore();
    const hub = new EventHub(store, new FakeClock(), silentLogger);
    expect(() => hub.commit((emit) => emit({ type: "notice" } as AppEvent))).toThrow();
    hub.commit((emit) =>
      emit({ type: "run.updated", run: { ...examples.run, request: "secret" } } as AppEvent),
    );
    expect(JSON.stringify(store.events.since(0, 1)[0]?.event)).not.toContain("secret");
  });

  test("replay returns what came after a seq, and asks for a resync when too far behind", () => {
    const store = createMemoryStore();
    const hub = new EventHub(store, new FakeClock(), silentLogger);
    hub.commit((emit) => {
      for (let n = 0; n < MAX_REPLAY + 10; n++) emit(notice(String(n)));
    });
    expect(hub.replay(MAX_REPLAY + 5)).toHaveLength(5);
    expect(hub.replay(MAX_REPLAY + 10)).toEqual([]);
    expect(hub.replay(9)).toBe("resync");
    expect(hub.replay(10)).toHaveLength(MAX_REPLAY);
    expect(hub.replay(MAX_REPLAY + 11)).toBe("resync");
    store.events.trim(3);
    expect(hub.replay(MAX_REPLAY + 6)).toBe("resync");
    expect(hub.replay(MAX_REPLAY + 7)).toHaveLength(3);
  });
});
