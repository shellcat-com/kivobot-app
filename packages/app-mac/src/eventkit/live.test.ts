// The opt-in live check of the EventKit helper (T44). It builds the helper into a temporary
// folder, reads the access macOS has given it (which never shows a prompt), and lists the
// calendars' names only when macOS has already given full access. It never asks for access,
// never writes, and never reads an event.
//
//   KIVO_LIVE_MAC=1 KIVO_LIVE_EVENTKIT=1 bun test packages/app-mac/src/eventkit/live.test.ts

import { afterAll, expect, test } from "bun:test";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { processRunner } from "../runner";
import { HelperBuilder } from "./build";
import { helperRequest, parseHelperReply } from "./helper";

const live = process.env.KIVO_LIVE_MAC === "1" && process.env.KIVO_LIVE_EVENTKIT === "1";
const dir = mkdtempSync(join(tmpdir(), "kivobot-eventkit-live-"));
afterAll(() => rmSync(dir, { recursive: true, force: true }));

(live ? test : test.skip)(
  "lists calendar names only if macOS already gave the helper access",
  async () => {
    const built = await new HelperBuilder({ binDir: join(dir, "bin") }).build();
    expect(built.ok).toBe(true);
    if (!built.ok) return;
    const run = async (op: "status" | "list_calendars", input: Record<string, unknown>) => {
      const started = performance.now();
      const output = await processRunner([built.binary]).run({
        source: helperRequest(op, input),
        timeoutMs: 15_000,
      });
      return { reply: parseHelperReply(output), ms: Math.round(performance.now() - started) };
    };

    const status = await run("status", { entity: "event" });
    expect(status.reply.kind).toBe("result");
    const given = status.reply.kind === "result" ? status.reply.result.status : null;
    console.log(`eventkit live: status ${given} in ${status.ms} ms`);
    if (given !== "granted") {
      console.log("eventkit live: no access yet, so the names are not listed. Nothing was asked.");
      return;
    }
    const names = await run("list_calendars", {});
    expect(names.reply.kind).toBe("result");
    const calendars =
      names.reply.kind === "result" ? (names.reply.result.calendars as unknown[]) : [];
    // The count only: the names are the owner's.
    console.log(`eventkit live: ${calendars.length} calendars listed in ${names.ms} ms`);
  },
  240_000,
);
