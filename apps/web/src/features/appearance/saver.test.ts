import { describe, expect, test } from "bun:test";
import type { Appearance, SettingsPatch } from "@kivobot/contracts";
import { DEFAULT_APPEARANCE } from "@kivobot/ui";
import {
  createSaver,
  type LookPatch,
  remainder,
  SAVE_DELAY_MS,
  type SaverDeps,
  toSettingsPatch,
} from "./saver";
import { readUnsent, UNSENT_KEY, watchSaveErrors, writeUnsent } from "./unsent";

/** A local storage that lives in the test. */
function fakeStorage(initial: Record<string, string> = {}) {
  const data = new Map(Object.entries(initial));
  return {
    data,
    getItem: (k: string) => data.get(k) ?? null,
    setItem: (k: string, v: string) => void data.set(k, v),
    removeItem: (k: string) => void data.delete(k),
  };
}

/** A fake clock: timers run only when the test says time has passed. */
function fakeClock() {
  let now = 0;
  let next = 1;
  const timers = new Map<number, { at: number; fn: () => void }>();
  return {
    set: (fn: () => void, ms: number) => {
      const id = next++;
      timers.set(id, { at: now + ms, fn });
      return id;
    },
    clear: (id: unknown) => void timers.delete(id as number),
    async advance(ms: number) {
      now += ms;
      for (;;) {
        const due = [...timers.entries()]
          .filter(([, t]) => t.at <= now)
          .sort((a, b) => a[1].at - b[1].at)[0];
        if (!due) break;
        timers.delete(due[0]);
        due[1].fn();
        await Promise.resolve();
      }
      // Let the save promises settle.
      for (let i = 0; i < 5; i++) await Promise.resolve();
    },
    pending: () => timers.size,
  };
}

function setup(opts: { online?: boolean; fail?: boolean; restore?: LookPatch } = {}) {
  const clock = fakeClock();
  const state = {
    saved: { ...DEFAULT_APPEARANCE } as Appearance,
    animate: true,
    online: opts.online ?? true,
    fail: opts.fail ?? false,
    gate: null as Promise<void> | null,
  };
  const sent: SettingsPatch[] = [];
  const applied: Appearance[] = [];
  const kept: LookPatch[] = [];
  const deps: SaverDeps = {
    saved: () => ({ appearance: state.saved, animateAvatars: state.animate }),
    fallback: () => ({ ...DEFAULT_APPEARANCE }) as Appearance,
    online: () => state.online,
    save: async (patch) => {
      sent.push(patch);
      if (state.gate) await state.gate;
      if (state.fail) throw new Error("The daemon said no.");
      state.saved = { ...state.saved, ...patch.appearance };
      if (patch.animateAvatars !== undefined) state.animate = patch.animateAvatars;
      return state.saved;
    },
    apply: (a) => void applied.push(a),
    setTimer: clock.set,
    clearTimer: clock.clear,
    restore: () => opts.restore ?? {},
    keep: (pending) => void kept.push(pending),
  };
  const saver = createSaver(deps);
  return { saver, clock, state, sent, applied, kept };
}

describe("appearance save flow (T16 packet, point 8)", () => {
  test("a change shows at once and is saved 300 ms after the last change", async () => {
    const { saver, clock, sent, applied } = setup();
    saver.change({ appearance: { darkThemeId: "moss" } });
    expect(applied.at(-1)?.darkThemeId).toBe("moss");
    expect(saver.appearance().darkThemeId).toBe("moss");
    expect(saver.store.getState().status).toBe("waiting");

    await clock.advance(SAVE_DELAY_MS - 1);
    expect(sent).toEqual([]);
    saver.change({ appearance: { contrast: 1.2 } });
    await clock.advance(SAVE_DELAY_MS - 1);
    expect(sent).toEqual([]);
    await clock.advance(1);
    expect(sent).toEqual([{ appearance: { darkThemeId: "moss", contrast: 1.2 } }]);
    expect(saver.store.getState()).toEqual({ pending: {}, status: "idle", error: null });
  });

  test("a failed save keeps the change on screen and Retry sends it again", async () => {
    const { saver, clock, state, sent, applied } = setup({ fail: true });
    saver.change({ appearance: { darkThemeId: "canyon" } });
    await clock.advance(SAVE_DELAY_MS);
    expect(sent.length).toBe(1);
    const s = saver.store.getState();
    expect(s.status).toBe("error");
    expect(s.error).toBe("The daemon said no.");
    // Still on screen: pending stays, and nothing put the old look back.
    expect(saver.appearance().darkThemeId).toBe("canyon");
    expect(applied.every((a) => a.darkThemeId === "canyon")).toBe(true);

    state.fail = false;
    await saver.retry();
    expect(sent.at(-1)).toEqual({ appearance: { darkThemeId: "canyon" } });
    expect(saver.store.getState().status).toBe("idle");
    expect(state.saved.darkThemeId).toBe("canyon");
  });

  test("while the daemon is away the change waits, then saves when it is back", async () => {
    const { saver, clock, state, sent } = setup({ online: false });
    saver.change({ appearance: { wordWrap: false } });
    await clock.advance(SAVE_DELAY_MS);
    expect(sent).toEqual([]);
    expect(saver.store.getState().status).toBe("offline");
    expect(saver.appearance().wordWrap).toBe(false);

    state.online = true;
    saver.reconnected();
    await clock.advance(0);
    expect(sent).toEqual([{ appearance: { wordWrap: false } }]);
    expect(saver.store.getState().status).toBe("idle");
  });

  test("a change made during a save is sent after it, and is not lost", async () => {
    const { saver, clock, state, sent } = setup();
    let release: () => void = () => {};
    state.gate = new Promise<void>((r) => {
      release = r;
    });
    saver.change({ appearance: { darkThemeId: "orchid" } });
    await clock.advance(SAVE_DELAY_MS);
    expect(saver.store.getState().status).toBe("saving");
    saver.change({ appearance: { darkThemeId: "paper" } });
    expect(saver.appearance().darkThemeId).toBe("paper");
    // The second change's timer fires while the first save is still out.
    await clock.advance(SAVE_DELAY_MS);
    expect(sent.length).toBe(1);
    state.gate = null;
    release();
    await clock.advance(0);
    expect(sent.map((p) => p.appearance?.darkThemeId)).toEqual(["orchid", "paper"]);
    expect(saver.appearance().darkThemeId).toBe("paper");
    expect(saver.store.getState()).toEqual({ pending: {}, status: "idle", error: null });
  });

  test("a saved change from another window shows here, under any change still pending", async () => {
    const { saver, clock, state, applied } = setup({ online: false });
    saver.change({ appearance: { contrast: 1.4 } });
    state.saved = { ...state.saved, darkThemeId: "graphite" };
    saver.savedChanged();
    await clock.advance(0);
    const last = applied.at(-1);
    expect(last?.darkThemeId).toBe("graphite");
    expect(last?.contrast).toBe(1.4);
  });

  test("with nothing pending, a saved change from elsewhere is left to the shell", async () => {
    const { saver, clock, state, applied } = setup();
    state.saved = { ...state.saved, darkThemeId: "moss" };
    saver.savedChanged();
    await clock.advance(0);
    expect(applied).toEqual([]);
    expect(saver.appearance().darkThemeId).toBe("moss");
  });

  test("Animate avatars goes through the same flow", async () => {
    const { saver, clock, sent, applied } = setup();
    saver.change({ animateAvatars: false });
    expect(saver.animateAvatars()).toBe(false);
    expect(applied).toEqual([]);
    await clock.advance(SAVE_DELAY_MS);
    expect(sent).toEqual([{ animateAvatars: false }]);
  });

  test("Reset puts every default back in one save", async () => {
    const { saver, clock, state, sent } = setup();
    state.saved = { ...state.saved, darkThemeId: "moss", contrast: 1.5, codeSize: 16 };
    state.animate = false;
    saver.reset();
    expect(saver.appearance()).toEqual(DEFAULT_APPEARANCE as Appearance);
    await clock.advance(SAVE_DELAY_MS);
    expect(sent).toEqual([{ appearance: { ...DEFAULT_APPEARANCE }, animateAvatars: true }]);
    expect(state.saved).toEqual(DEFAULT_APPEARANCE as Appearance);
  });

  test("remainder keeps only what changed again while a save was out", () => {
    expect(
      remainder(
        { appearance: { darkThemeId: "paper", contrast: 1.1 }, animateAvatars: true },
        { appearance: { darkThemeId: "orchid", contrast: 1.1 }, animateAvatars: true },
      ),
    ).toEqual({ appearance: { darkThemeId: "paper" } });
    expect(toSettingsPatch({ appearance: {} })).toEqual({});
  });
});

describe("unsent changes survive a reload (review round 2)", () => {
  test("a flush inside the save delay sends the change at once, as on pagehide", async () => {
    const { saver, clock, sent } = setup();
    saver.change({ appearance: { darkThemeId: "moss" } });
    await clock.advance(SAVE_DELAY_MS - 100);
    expect(sent).toEqual([]);
    await saver.flush();
    expect(sent).toEqual([{ appearance: { darkThemeId: "moss" } }]);
    // The delayed save has nothing left to send.
    await clock.advance(SAVE_DELAY_MS);
    expect(sent.length).toBe(1);
  });

  test("each pending change is kept, and cleared once it is saved", async () => {
    const { saver, clock, kept } = setup();
    saver.change({ appearance: { darkThemeId: "moss" } });
    saver.change({ animateAvatars: false });
    expect(kept).toEqual([
      { appearance: { darkThemeId: "moss" } },
      { appearance: { darkThemeId: "moss" }, animateAvatars: false },
    ]);
    await clock.advance(SAVE_DELAY_MS);
    expect(kept.at(-1)).toEqual({});
  });

  test("a change that could not be sent stays kept: offline, and after a failed save", async () => {
    const offline = setup({ online: false });
    offline.saver.change({ appearance: { contrast: 1.3 } });
    await offline.saver.flush();
    expect(offline.kept.at(-1)).toEqual({ appearance: { contrast: 1.3 } });

    const failing = setup({ fail: true });
    failing.saver.change({ appearance: { codeSize: 15 } });
    await failing.clock.advance(SAVE_DELAY_MS);
    expect(failing.kept.at(-1)).toEqual({ appearance: { codeSize: 15 } });
  });

  test("after a reload the kept change is on top of the saved look, and is sent", async () => {
    const restore = { appearance: { darkThemeId: "canyon" as const }, animateAvatars: false };
    const { saver, clock, state, sent, applied } = setup({ restore });
    expect(saver.appearance().darkThemeId).toBe("canyon");
    expect(saver.animateAvatars()).toBe(false);
    expect(saver.store.getState().status).toBe("waiting");

    // The first snapshot arrives and the shell paints the saved look over the cache.
    saver.savedChanged();
    await clock.advance(0);
    expect(applied.at(-1)?.darkThemeId).toBe("canyon");

    await clock.advance(SAVE_DELAY_MS);
    expect(sent).toEqual([{ appearance: { darkThemeId: "canyon" }, animateAvatars: false }]);
    expect(state.saved.darkThemeId).toBe("canyon");
    expect(saver.store.getState()).toEqual({ pending: {}, status: "idle", error: null });
  });

  test("a kept change restored before the daemon is reachable goes out on reconnect", async () => {
    const { saver, clock, state, sent } = setup({
      online: false,
      restore: { appearance: { wordWrap: false } },
    });
    await clock.advance(SAVE_DELAY_MS);
    expect(sent).toEqual([]);
    expect(saver.store.getState().status).toBe("offline");
    state.online = true;
    saver.reconnected();
    await clock.advance(0);
    expect(sent).toEqual([{ appearance: { wordWrap: false } }]);
  });

  test("with nothing kept the saver starts idle and sets no timer", () => {
    const { saver, clock } = setup();
    expect(saver.store.getState()).toEqual({ pending: {}, status: "idle", error: null });
    expect(clock.pending()).toBe(0);
  });

  test("local storage round trip: written, read back, and removed when empty", () => {
    const store = fakeStorage();
    const patch = {
      appearance: { darkThemeId: "moss" as const, contrast: 1.2 },
      animateAvatars: false,
    };
    writeUnsent(patch, store);
    expect(readUnsent(store)).toEqual(patch);
    writeUnsent({}, store);
    expect(store.data.has(UNSENT_KEY)).toBe(false);
    expect(readUnsent(store)).toEqual({});
    expect(readUnsent(null)).toEqual({});
  });

  test("damaged kept changes are dropped field by field, and never throw", () => {
    const read = (raw: string) => readUnsent(fakeStorage({ [UNSENT_KEY]: raw }));
    for (const raw of ["{not json", "null", "42", '"text"', "[]", '{"appearance":7}']) {
      expect(read(raw), raw).toEqual({});
    }
    expect(
      read(
        '{"appearance":{"interfaceFont":5,"contrast":9,"darkThemeId":"moss"},"animateAvatars":"no"}',
      ),
    ).toEqual({ appearance: { darkThemeId: "moss" } });
    const broken = {
      getItem: () => {
        throw new Error("blocked");
      },
      setItem: () => {
        throw new Error("full");
      },
      removeItem: () => {},
    };
    expect(readUnsent(broken)).toEqual({});
    expect(() => writeUnsent({ animateAvatars: true }, broken)).not.toThrow();
  });
});

describe("a failed save is seen with Settings closed (review round 2)", () => {
  test("one notice per failure, none for a save that works", async () => {
    const { saver, clock, state } = setup({ fail: true });
    let notices = 0;
    const stop = watchSaveErrors(saver.store, () => {
      notices += 1;
    });
    saver.change({ appearance: { darkThemeId: "canyon" } });
    await clock.advance(SAVE_DELAY_MS);
    expect(saver.store.getState().status).toBe("error");
    expect(notices).toBe(1);

    // Still failed, and nothing new happened: no second notice.
    saver.savedChanged();
    await clock.advance(0);
    expect(notices).toBe(1);

    // Retry fails again: that is a new failure.
    await saver.retry();
    expect(notices).toBe(2);

    state.fail = false;
    await saver.retry();
    expect(saver.store.getState().status).toBe("idle");
    expect(notices).toBe(2);

    stop();
    state.fail = true;
    saver.change({ appearance: { darkThemeId: "moss" } });
    await clock.advance(SAVE_DELAY_MS);
    expect(notices).toBe(2);
  });
});
