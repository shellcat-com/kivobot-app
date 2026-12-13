import { describe, expect, test } from "bun:test";
import type { LiveEvent } from "@kivobot/contracts";
import { FakeClock, systemClock } from "@kivobot/core/clock";
import type { Logger } from "@kivobot/core/ports";
import { TerminalService } from "./terminal";

// biome-ignore lint/suspicious/noControlCharactersInRegex: stripping terminal codes in a test
const strip = (s: string) => s.replace(/\x1b\[[0-9;?]*[A-Za-z]|\x1b\][^\x07]*\x07|\r/g, "");

function recorder() {
  const lines: string[] = [];
  const log: Logger = {
    info: (event, fields) => lines.push(JSON.stringify({ event, ...fields })),
    warn: (event, fields) => lines.push(JSON.stringify({ event, ...fields })),
    error: (event, fields) => lines.push(JSON.stringify({ event, ...fields })),
  };
  return { lines, log };
}

async function until(check: () => boolean, ms = 10_000): Promise<boolean> {
  const end = Date.now() + ms;
  while (Date.now() < end) {
    if (check()) return true;
    await Bun.sleep(20);
  }
  return false;
}

describe("the sign-in terminal", () => {
  test("relays an interactive shell session, and no byte of it reaches the log", async () => {
    const { lines, log } = recorder();
    const events: LiveEvent[] = [];
    const terminals = new TerminalService({ clock: systemClock, log, emit: (e) => events.push(e) });
    const output = () =>
      strip(
        events
          .filter((e) => e.type === "terminal.data")
          .map((e) => (e.type === "terminal.data" ? e.data : ""))
          .join(""),
      );
    let exitCode: number | null = null;
    const id = await terminals.open({
      connectionId: "claude",
      argv: ["/bin/sh", "-i"],
      env: { PATH: "/usr/bin:/bin", HOME: "/tmp", PS1: "$ " },
      cwd: "/tmp",
      onExit: (code) => {
        exitCode = code;
      },
    });
    expect(terminals.isOpen()).toBe(true);
    await Bun.sleep(200);
    terminals.input(id, "echo kivo-$((40+2))\n");
    expect(await until(() => output().includes("kivo-42"))).toBe(true);
    terminals.resize(id, 120, 40);
    terminals.input(id, "stty size\n");
    expect(await until(() => output().includes("40 120"))).toBe(true);
    terminals.input(id, "printf 'secret-code-%s\\n' 7781\n");
    expect(await until(() => output().includes("secret-code-7781"))).toBe(true);
    terminals.input(id, "exit 3\n");
    expect(await until(() => exitCode !== null)).toBe(true);
    expect(exitCode as number | null).toBe(3);
    expect(events.at(-1)).toEqual({ type: "terminal.exit", terminalId: id, code: 3 });
    expect(terminals.isOpen()).toBe(false);

    const logged = lines.join("\n");
    for (const typed of ["kivo", "echo", "stty", "secret", "7781", "40 120"]) {
      expect(logged).not.toContain(typed);
    }
    expect(lines.map((l) => JSON.parse(l).event)).toEqual(["terminal.opened", "terminal.exited"]);
  });

  test("close kills the command; input to a closed terminal is not_found", async () => {
    const { log } = recorder();
    const events: LiveEvent[] = [];
    const terminals = new TerminalService({ clock: systemClock, log, emit: (e) => events.push(e) });
    const id = await terminals.open({
      connectionId: "c",
      argv: ["/bin/sh", "-c", "sleep 30"],
      env: { PATH: "/usr/bin:/bin" },
      cwd: "/tmp",
    });
    terminals.close(id);
    expect(await until(() => events.some((e) => e.type === "terminal.exit"))).toBe(true);
    expect(() => terminals.input(id, "x")).toThrow("That sign-in terminal is closed.");
  });

  test("only one at a time: a new one starts after the old command has ended", async () => {
    const { log } = recorder();
    const events: LiveEvent[] = [];
    const terminals = new TerminalService({ clock: systemClock, log, emit: (e) => events.push(e) });
    // The old command ignores SIGHUP, so it lives through the whole kill grace.
    const first = await terminals.open({
      connectionId: "c",
      argv: ["/bin/sh", "-c", "trap '' HUP; sleep 30"],
      env: { PATH: "/usr/bin:/bin" },
      cwd: "/tmp",
    });
    await Bun.sleep(100);
    const order: string[] = [];
    const exited = events.length;
    const second = await terminals.open({
      connectionId: "c",
      argv: ["/bin/sh", "-c", "sleep 30"],
      env: { PATH: "/usr/bin:/bin" },
      cwd: "/tmp",
      onExit: () => order.push("second-exit"),
    });
    expect(second).not.toBe(first);
    // open() returned only after the first terminal's exit went out.
    const firstExit = events.findIndex((e) => e.type === "terminal.exit" && e.terminalId === first);
    expect(firstExit).toBeGreaterThanOrEqual(exited);
    expect(terminals.isOpen()).toBe(true);
    await terminals.closeAll();
    expect(events.some((e) => e.type === "terminal.exit" && e.terminalId === second)).toBe(true);
    expect(order).toEqual(["second-exit"]);
  });

  test("it is killed after 10 minutes", async () => {
    const { log } = recorder();
    const clock = new FakeClock();
    const events: LiveEvent[] = [];
    const terminals = new TerminalService({ clock, log, emit: (e) => events.push(e) });
    await terminals.open({
      connectionId: "c",
      argv: ["/bin/sh", "-c", "sleep 30"],
      env: { PATH: "/usr/bin:/bin" },
      cwd: "/tmp",
    });
    clock.advance(10 * 60 * 1000 - 1);
    expect(terminals.isOpen()).toBe(true);
    clock.advance(1);
    expect(await until(() => events.some((e) => e.type === "terminal.exit"))).toBe(true);
    expect(terminals.isOpen()).toBe(false);
  });
});
