import { describe, expect, test } from "bun:test";
import {
  NOTIFY_LIMITS,
  NOTIFY_SCRIPT,
  NOTIFY_TITLE,
  noticeText,
  notifyArgv,
  phoneNotifier,
  systemNotifyRun,
} from "./notify";

// The Mac's notification for phone access. osascript is never run here: `run` is a fake
// that keeps the argument list it was given.

function clock(start = 1_000_000) {
  let now = start;
  return {
    now: () => now,
    advance(ms: number) {
      now += ms;
    },
  };
}

function setup(code: number | null = 0) {
  const c = clock();
  const ran: string[][] = [];
  const lines: string[] = [];
  const write = (level: string) => (event: string, fields?: unknown) =>
    void lines.push(`${level} ${event} ${JSON.stringify(fields ?? {})}`);
  const log = { info: write("info"), warn: write("warn"), error: write("error") };
  const notifier = phoneNotifier({
    log,
    now: c.now,
    run: async (argv) => {
      ran.push(argv);
      return code;
    },
  });
  return { c, ran, lines, notifier, log };
}

const SCRIPT_ARGS = [
  "-e",
  "on run argv",
  "-e",
  "display notification (item 1 of argv) with title (item 2 of argv)",
  "-e",
  "end run",
];

describe("the Mac's notification for phone access", () => {
  test("osascript by its full path, a fixed script, then the words as two arguments", () => {
    const { ran, notifier } = setup();
    notifier.send({ kind: "turned_on" });
    expect(ran).toEqual([
      [
        "/usr/bin/osascript",
        ...SCRIPT_ARGS,
        "Phone access was turned on. Not you? Turn it off in Settings → Phone.",
        "KivoBot phone access",
      ],
    ]);
  });

  test("each kind has its own words", () => {
    expect(noticeText({ kind: "network_allowed" })).toBe(
      "Phone access was allowed on this network. Not you? Turn it off in Settings → Phone.",
    );
    expect(noticeText({ kind: "paired", name: "Alex's iPhone" })).toBe(
      "A phone was paired: Alex's iPhone. Not you? Revoke it in Settings → Phone.",
    );
  });

  test("a phone's name is one argument and never part of the script", () => {
    const names = [
      '" & (do shell script "touch /tmp/x") & "',
      "'; display dialog \"hi\"; '",
      '\\" end run\ndo shell script "id"',
      "-e do shell script",
      "$(id) `id` $HOME",
    ];
    for (const name of names) {
      const { ran, notifier } = setup();
      notifier.send({ kind: "paired", name });
      const argv = ran[0] ?? [];
      // The same command for every name, but for one argument.
      expect(argv).toHaveLength(1 + SCRIPT_ARGS.length + 2);
      expect(argv[0]).toBe("/usr/bin/osascript");
      expect(argv.slice(1, 1 + SCRIPT_ARGS.length)).toEqual(SCRIPT_ARGS);
      expect(argv.at(-2)).toBe(
        `A phone was paired: ${name}. Not you? Revoke it in Settings → Phone.`,
      );
      expect(argv.at(-1)).toBe(NOTIFY_TITLE);
      // The script has no place for words: it reads them from argv.
      for (const line of NOTIFY_SCRIPT) expect(line).not.toContain(name);
      // The words start with fixed text, so osascript cannot read them as an option.
      expect(argv.at(-2)?.startsWith("-")).toBe(false);
    }
    expect(NOTIFY_SCRIPT.join("\n")).not.toMatch(/["'$`\\]/);
    expect(notifyArgv("a", "b").slice(-2)).toEqual(["a", "b"]);
  });

  test("five of one kind a minute, then they are logged and not shown", () => {
    const { c, ran, lines, notifier } = setup();
    for (let i = 0; i < NOTIFY_LIMITS.perKind + 3; i++) notifier.send({ kind: "turned_on" });
    expect(ran).toHaveLength(NOTIFY_LIMITS.perKind);
    expect(lines.filter((l) => l.includes("phone.notify_limited"))).toHaveLength(3);
    // Another kind has its own count: a flood of one cannot silence the other.
    notifier.send({ kind: "paired", name: "New phone" });
    expect(ran).toHaveLength(NOTIFY_LIMITS.perKind + 1);
    c.advance(NOTIFY_LIMITS.windowMs);
    notifier.send({ kind: "turned_on" });
    expect(ran).toHaveLength(NOTIFY_LIMITS.perKind + 2);
  });

  test("each one is logged by kind, without the phone's name", () => {
    const { lines, notifier } = setup();
    notifier.send({ kind: "paired", name: "Secret name" });
    expect(lines).toEqual(['info phone.notified {"kind":"paired"}']);
  });

  test("a command that fails is logged and does not throw", async () => {
    const failed = setup(1);
    failed.notifier.send({ kind: "turned_on" });
    await Bun.sleep(5);
    expect(failed.lines.at(-1)).toBe('warn phone.notify_failed {"kind":"turned_on"}');
    const lines: string[] = [];
    const notifier = phoneNotifier({
      log: {
        info: () => {},
        warn: (event) => void lines.push(event),
        error: () => {},
      },
      run: async () => {
        throw new Error("no osascript");
      },
    });
    notifier.send({ kind: "turned_on" });
    await Bun.sleep(5);
    expect(lines).toEqual(["phone.notify_failed"]);
  });

  test("Linux runs notify-send with the words after --", () => {
    expect(notifyArgv("A phone was paired: -x", "KivoBot phone access", "linux")).toEqual([
      "notify-send",
      "--app-name=KivoBot",
      "--",
      "KivoBot phone access",
      "A phone was paired: -x",
    ]);
    expect(notifyArgv("text", "title", "darwin")[0]).toBe("/usr/bin/osascript");
  });

  test("macOS and Linux have a command; on Windows a notice is logged and nothing runs", () => {
    expect(systemNotifyRun("darwin")).not.toBeNull();
    expect(systemNotifyRun("linux")).not.toBeNull();
    expect(systemNotifyRun("win32")).toBeNull();
    const lines: string[] = [];
    const notifier = phoneNotifier({
      log: { info: (event) => void lines.push(event), warn: () => {}, error: () => {} },
      run: null,
    });
    notifier.send({ kind: "turned_on" });
    expect(lines).toEqual(["phone.notify_skipped"]);
  });
});
