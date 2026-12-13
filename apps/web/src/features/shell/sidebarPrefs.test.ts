import { afterEach, describe, expect, test } from "bun:test";
import {
  clampSidebarWidth,
  dragResult,
  maxSidebarWidth,
  readSidebarWidth,
  SIDEBAR_DEFAULT,
  SIDEBAR_WIDTH_KEY,
  separatorKey,
  writeSidebarWidth,
} from "./sidebarPrefs";
import { useShell } from "./store";

// T48: the roster's width. Clamped to 240 to 420 px, never so wide that the chat drops
// below 480 px, folded when a drag ends below 180 px, and kept per device.

const before = Object.getOwnPropertyDescriptor(globalThis, "localStorage");

function fakeStorage(): Map<string, string> {
  const store = new Map<string, string>();
  const fake = {
    getItem: (k: string) => store.get(k) ?? null,
    setItem: (k: string, v: string) => void store.set(k, v),
    removeItem: (k: string) => void store.delete(k),
  };
  Object.defineProperty(globalThis, "localStorage", { value: fake, configurable: true });
  return store;
}

afterEach(() => {
  if (before) Object.defineProperty(globalThis, "localStorage", before);
  else delete (globalThis as { localStorage?: unknown }).localStorage;
  useShell.setState({ sidebarWidth: SIDEBAR_DEFAULT, sidebarCollapsed: false });
});

describe("the width is clamped", () => {
  test("to 240 and 420 px", () => {
    expect(clampSidebarWidth(100)).toBe(240);
    expect(clampSidebarWidth(240)).toBe(240);
    expect(clampSidebarWidth(333.4)).toBe(333);
    expect(clampSidebarWidth(420)).toBe(420);
    expect(clampSidebarWidth(900)).toBe(420);
  });

  test("so the chat keeps 480 px", () => {
    expect(maxSidebarWidth(1440)).toBe(420);
    // 1000 - 480 leaves 520, so 420 still fits.
    expect(maxSidebarWidth(1000)).toBe(420);
    expect(maxSidebarWidth(880)).toBe(400);
    expect(maxSidebarWidth(840)).toBe(360);
    // From 1200 px the details panel sits beside the chat and takes its room too.
    expect(maxSidebarWidth(1200, 360)).toBe(360);
    expect(maxSidebarWidth(1440, 360)).toBe(420);
    // Never below the smallest width, even when the window is tight.
    expect(maxSidebarWidth(600)).toBe(240);
    expect(clampSidebarWidth(400, maxSidebarWidth(840))).toBe(360);
  });

  test("a drag that ends below 180 px folds the roster", () => {
    expect(dragResult(179, 420)).toEqual({ fold: true });
    expect(dragResult(40, 420)).toEqual({ fold: true });
    expect(dragResult(180, 420)).toEqual({ width: 240 });
    expect(dragResult(400, 420)).toEqual({ width: 400 });
    expect(dragResult(500, 360)).toEqual({ width: 360 });
  });
});

describe("the separator's keys", () => {
  test("Left and Right move 16 px, 48 px with Shift, inside the range", () => {
    expect(separatorKey("ArrowRight", false, 288, 420)).toBe(304);
    expect(separatorKey("ArrowLeft", false, 288, 420)).toBe(272);
    expect(separatorKey("ArrowRight", true, 288, 420)).toBe(336);
    expect(separatorKey("ArrowLeft", true, 288, 420)).toBe(240);
    expect(separatorKey("ArrowLeft", false, 240, 420)).toBe(240);
    expect(separatorKey("ArrowRight", true, 400, 420)).toBe(420);
    expect(separatorKey("ArrowRight", false, 352, 360)).toBe(360);
  });

  test("Home, End, and Enter", () => {
    expect(separatorKey("Home", false, 300, 420)).toBe(240);
    expect(separatorKey("End", false, 300, 420)).toBe(420);
    expect(separatorKey("End", false, 300, 360)).toBe(360);
    expect(separatorKey("Enter", false, 400, 420)).toBe(288);
  });

  test("other keys do nothing", () => {
    for (const key of ["ArrowUp", "ArrowDown", " ", "Tab", "a", "Escape"]) {
      expect(separatorKey(key, false, 300, 420)).toBeNull();
    }
  });
});

describe("the width is remembered", () => {
  test("as a number under kivobot.sidebarWidth", () => {
    const store = fakeStorage();
    expect(readSidebarWidth()).toBe(288);
    useShell.getState().setSidebarWidth(400);
    expect(store.get(SIDEBAR_WIDTH_KEY)).toBe("400");
    expect(readSidebarWidth()).toBe(400);
    expect(useShell.getState().sidebarWidth).toBe(400);
  });

  test("a stored width outside 240 to 420, or not a number, is ignored", () => {
    const store = fakeStorage();
    for (const bad of ["239", "421", "0", "-300", "abc", "", "  ", "300.5", "NaN", "1e3"]) {
      store.set(SIDEBAR_WIDTH_KEY, bad);
      expect(readSidebarWidth()).toBe(SIDEBAR_DEFAULT);
    }
    store.set(SIDEBAR_WIDTH_KEY, "240");
    expect(readSidebarWidth()).toBe(240);
    store.set(SIDEBAR_WIDTH_KEY, "420");
    expect(readSidebarWidth()).toBe(420);
  });

  test("the store refuses a width outside the range", () => {
    const store = fakeStorage();
    useShell.getState().setSidebarWidth(500);
    useShell.getState().setSidebarWidth(100);
    useShell.getState().setSidebarWidth(300.5);
    expect(useShell.getState().sidebarWidth).toBe(SIDEBAR_DEFAULT);
    expect(store.has(SIDEBAR_WIDTH_KEY)).toBe(false);
  });

  test("storage that throws never breaks it", () => {
    Object.defineProperty(globalThis, "localStorage", {
      get() {
        throw new Error("blocked");
      },
      configurable: true,
    });
    expect(readSidebarWidth()).toBe(SIDEBAR_DEFAULT);
    expect(() => writeSidebarWidth(300)).not.toThrow();
    useShell.getState().setSidebarWidth(300);
    expect(useShell.getState().sidebarWidth).toBe(300);
  });

  test("storage whose calls throw never breaks it either", () => {
    const refuse = () => {
      throw new Error("quota");
    };
    Object.defineProperty(globalThis, "localStorage", {
      value: { getItem: refuse, setItem: refuse, removeItem: refuse },
      configurable: true,
    });
    expect(readSidebarWidth()).toBe(SIDEBAR_DEFAULT);
    expect(() => writeSidebarWidth(300)).not.toThrow();
  });
});
