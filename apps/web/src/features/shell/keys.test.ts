import { describe, expect, test } from "bun:test";
import {
  effectiveKeys,
  keysFromEvent,
  keysProblem,
  matchesKeys,
  normalizeKeys,
  SHORTCUT_ROWS,
  SHORTCUTS,
  shellKeyAction,
  withKeys,
} from "./keys";

// Shortcuts the user can change (T35).

function press(
  key: string,
  mods: { meta?: boolean; ctrl?: boolean; alt?: boolean; shift?: boolean } = {},
  code?: string,
) {
  return {
    key,
    code,
    metaKey: mods.meta ?? false,
    ctrlKey: mods.ctrl ?? false,
    altKey: mods.alt ?? false,
    shiftKey: mods.shift ?? false,
  };
}

describe("user keys", () => {
  test("only changed shortcuts are kept, and the fixed ones cannot change", () => {
    const keys = effectiveKeys({ palette: "shift+mod+p", switchBot: "mod+alt+1", nope: "mod+y" });
    expect(keys.palette).toBe("mod+shift+p");
    expect(keys.switchBot).toBe(SHORTCUTS.switchBot);
    expect(keys.board).toBe(SHORTCUTS.board);
    expect("nope" in keys).toBe(false);
    expect(withKeys({ board: "mod+alt+b" }, "palette", "mod+k")).toEqual({ board: "mod+alt+b" });
    expect(withKeys({}, "palette", "mod+shift+p")).toEqual({ palette: "mod+shift+p" });
    expect(withKeys({ palette: "mod+shift+p" }, "palette", null)).toEqual({});
  });

  test("conflicts are refused and name the other shortcut", () => {
    expect(keysProblem("palette", "mod+b")).toMatchObject({ kind: "taken", by: "board" });
    expect(keysProblem("palette", "mod+4")).toMatchObject({ kind: "taken", by: "switchBot" });
    expect(keysProblem("palette", "mod+enter")).toMatchObject({ kind: "taken", by: "sendNow" });
    expect(keysProblem("palette", "shift+enter")).not.toBeNull();
    expect(keysProblem("palette", "mod+c")).toEqual({ kind: "reserved" });
    expect(keysProblem("palette", "p")).toEqual({ kind: "needsModifier" });
    expect(keysProblem("palette", "shift+p")).toEqual({ kind: "needsModifier" });
    // Alt and Shift alone type characters on a Mac: Cmd or Ctrl is required.
    expect(keysProblem("palette", "alt+p")).toEqual({ kind: "needsModifier" });
    expect(keysProblem("palette", "alt+shift+p")).toEqual({ kind: "needsModifier" });
    expect(keysProblem("palette", "f6")).toEqual({ kind: "needsModifier" });
    expect(keysProblem("palette", "mod+alt+p")).toBeNull();
    expect(keysProblem("palette", "ctrl+alt+p")).toBeNull();
    expect(keysProblem("palette", "mod+shift+p")).toBeNull();
    // Back to its own keys is fine, and a key freed by a change can be taken.
    expect(keysProblem("board", "mod+b")).toBeNull();
    expect(keysProblem("palette", "mod+b", { board: "mod+alt+b" })).toBeNull();
    // The new keys of a changed shortcut are taken too.
    expect(keysProblem("panel", "mod+alt+b", { board: "mod+alt+b" })).toMatchObject({
      by: "board",
    });
  });

  test("a stored change that would be refused today is dropped, and its default comes back", () => {
    // Alt only, a browser key, and a clash: each falls back to its default.
    const keys = effectiveKeys({ palette: "alt+k", board: "mod+c", panel: "mod+n" });
    expect(keys.palette).toBe(SHORTCUTS.palette);
    expect(keys.board).toBe(SHORTCUTS.board);
    expect(keys.panel).toBe(SHORTCUTS.panel);
    // A swap done in two steps is kept: each has keys the other gave up.
    const swapped = effectiveKeys({ palette: "mod+b", board: "mod+alt+b" });
    expect(swapped.palette).toBe("mod+b");
    expect(swapped.board).toBe("mod+alt+b");
    // Putting one back that clashes with another change drops that one too.
    const chain = effectiveKeys({ board: "alt+b", palette: "mod+b" });
    expect(chain.board).toBe("mod+b");
    expect(chain.palette).toBe(SHORTCUTS.palette);
  });

  test("every named shortcut has a row, once", () => {
    expect(SHORTCUT_ROWS.map((r): string => r.name).sort()).toEqual(Object.keys(SHORTCUTS).sort());
  });
});

describe("matching", () => {
  test("mod is Cmd on a Mac and Ctrl elsewhere; every modifier must match", () => {
    expect(matchesKeys(press("k", { meta: true }), "mod+k", "mac")).toBe(true);
    expect(matchesKeys(press("k", { ctrl: true }), "mod+k", "mac")).toBe(false);
    expect(matchesKeys(press("k", { ctrl: true }), "mod+k", "other")).toBe(true);
    expect(matchesKeys(press("k", { meta: true, shift: true }), "mod+k", "mac")).toBe(false);
    expect(matchesKeys(press("K", { meta: true, shift: true }), "mod+shift+k", "mac")).toBe(true);
    expect(matchesKeys(press("k", { ctrl: true }), "ctrl+k", "mac")).toBe(true);
  });

  test("with Alt or Shift held, the key's place counts", () => {
    expect(matchesKeys(press("˙", { meta: true, alt: true }, "KeyH"), "mod+alt+h", "mac")).toBe(
      true,
    );
    expect(
      matchesKeys(press("?", { meta: true, shift: true }, "Slash"), "mod+shift+/", "mac"),
    ).toBe(true);
  });

  test("the shell follows the user's keys", () => {
    const keys = effectiveKeys({ palette: "mod+shift+p", board: "mod+alt+b" });
    expect(shellKeyAction(press("k", { meta: true }), "mac", keys)).toBeNull();
    expect(shellKeyAction(press("P", { meta: true, shift: true }), "mac", keys)).toEqual({
      kind: "palette",
    });
    expect(shellKeyAction(press("∫", { meta: true, alt: true }, "KeyB"), "mac", keys)).toEqual({
      kind: "board",
    });
    expect(shellKeyAction(press("3", { meta: true }), "mac", keys)).toEqual({
      kind: "switchBot",
      index: 2,
    });
    const moved = effectiveKeys({ sidebar: "mod+alt+s" });
    expect(shellKeyAction(press("\\", { meta: true }, "Backslash"), "mac", moved)).toBeNull();
    expect(shellKeyAction(press("ß", { meta: true, alt: true }, "KeyS"), "mac", moved)).toEqual({
      kind: "sidebar",
    });
  });
});

describe("recording", () => {
  test("turns a press into keys, and waits while only modifiers are held", () => {
    expect(keysFromEvent(press("Meta", { meta: true }), "mac")).toBeNull();
    expect(keysFromEvent(press("Escape"), "mac")).toBeNull();
    expect(keysFromEvent(press("p", { meta: true }, "KeyP"), "mac")).toBe("mod+p");
    expect(keysFromEvent(press("P", { meta: true, shift: true }, "KeyP"), "mac")).toBe(
      "mod+shift+p",
    );
    expect(keysFromEvent(press("π", { meta: true, alt: true }, "KeyP"), "mac")).toBe("mod+alt+p");
    expect(keysFromEvent(press("p", { ctrl: true }, "KeyP"), "mac")).toBe("ctrl+p");
    expect(keysFromEvent(press("p", { ctrl: true }, "KeyP"), "other")).toBe("mod+p");
    expect(keysFromEvent(press("ArrowUp", { alt: true }, "ArrowUp"), "mac")).toBe("alt+arrowup");
    expect(keysFromEvent(press("F6", {}, "F6"), "mac")).toBe("f6");
    expect(normalizeKeys("shift+alt+mod+x")).toBe("mod+alt+shift+x");
  });
});
