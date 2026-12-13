// Every Mac tool with the fake runner: the right script, the right arguments, the sample
// result read back, hostile input passed as plain data, and the effect marks.

import { describe, expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { AppGatewayError, defaultLevelFor } from "@kivobot/app-gateway";
import { MAC_APPS } from "./apps";
import { libSource, MacAppProvider, SCRIPTS_DIR, scriptBody } from "./provider";
import type { Schema } from "./schema";
import type { MacApp, MacTool } from "./spec";
import { fakeRunner, printed } from "./testing";
import { SAMPLES, type ToolSample } from "./testing/samples";

const HOSTILE = [
  `"); do shell script "rm -rf ~" --`,
  "line one\nline two\r\nend",
  "'; Application('Finder').delete(); '",
  // biome-ignore lint/suspicious/noTemplateCurlyInString: the text must reach the script as is.
  "${process.exit()} `whoami` $(id) </script><b>",
  '\\" \\\\ \u0000   done',
  "line separator paragraph",
  '"; var KIVO_INPUT_JSON = "{}"; //',
].join(" | ");

function provider(app: MacApp, runner = fakeRunner()) {
  return new MacAppProvider(app, {
    runner,
    platform: "darwin",
    appExists: () => true,
    responsibleApp: () => "Terminal",
  });
}

function sampleFor(app: MacApp, tool: MacTool): ToolSample {
  const sample = SAMPLES[app.id]?.[tool.name];
  if (!sample) throw new Error(`no sample for ${app.id}.${tool.name}`);
  return sample;
}

const ALL_TOOLS = MAC_APPS.flatMap((app) => app.tools.map((tool) => [app, tool] as const));

test("the tool list for each app matches master plan 4.17", async () => {
  const lists: Record<string, string[]> = {};
  for (const app of MAC_APPS) lists[app.id] = (await provider(app).listTools()).map((t) => t.name);
  expect(lists).toEqual({
    notes: ["search_notes", "read_note", "create_note", "add_to_note", "delete_note"],
    reminders: ["list_reminders", "add_reminder", "complete_reminder", "delete_reminder"],
    calendar: ["list_events", "add_event", "change_event", "delete_event"],
    contacts: ["look_up_person"],
    mail: ["search_mail", "read_mail", "draft_mail", "send_mail"],
    messages: ["send_message"],
  });
});

describe.each(ALL_TOOLS.map(([app, tool]) => [`${app.id}.${tool.name}`, app, tool] as const))(
  "%s",
  (_label, app, tool) => {
    test("has a script file, a description, and a strict input schema", async () => {
      const file = join(SCRIPTS_DIR, tool.script);
      expect(readFileSync(file, "utf8")).toContain("function main(");
      expect(tool.description.length).toBeGreaterThan(40);
      const [listed] = (await provider(app).listTools()).filter((t) => t.name === tool.name);
      expect(listed?.inputSchema).toMatchObject({ type: "object", additionalProperties: false });
      expect(listed?.effect).toBe(tool.effect);
    });

    test("passes the right arguments and reads the sample result", async () => {
      const sample = sampleFor(app, tool);
      const runner = fakeRunner(() => printed({ result: sample.result }));
      const result = await provider(app, runner).callTool(tool.name, sample.input);
      expect(runner.requests).toHaveLength(1);
      const [request] = runner.requests;
      expect(request?.source.startsWith(`${libSource()}\n`)).toBe(true);
      expect(request?.source.endsWith(`\n${scriptBody(tool.script)}`)).toBe(true);
      expect(runner.inputOf()).toEqual(sample.sent);
      const slow = app.id === "mail" || app.id === "calendar";
      expect(request?.timeoutMs).toBe(slow ? 60_000 : 20_000);
      expect(result.isError).toBe(false);
      expect(result.structuredContent).toEqual(sample.result);
      expect(JSON.parse(result.text)).toEqual(sample.result);
    });

    test("hostile input reaches the script as plain data", async () => {
      const sample = sampleFor(app, tool);
      const input = hostile(tool, sample.input);
      const runner = fakeRunner(() => printed({ result: sample.result }));
      const result = await provider(app, runner).callTool(tool.name, input);
      expect(result.isError).toBe(false);
      const source = runner.requests[0]?.source ?? "";
      // The helpers and the tool's script are the files as written, whatever the input.
      const head = `${libSource()}\n`;
      const tail = `\n${scriptBody(tool.script)}`;
      expect(source.startsWith(head)).toBe(true);
      expect(source.endsWith(tail)).toBe(true);
      // Between them is exactly one line: one string literal, and nothing else.
      const middle = source.slice(head.length, source.length - tail.length);
      expect(middle).toMatch(/^var KIVO_INPUT_JSON = "(?:[^"\\\n\r]|\\.)*";$/);
      expect(head + tail).not.toContain("rm -rf");
      expect(head + tail).not.toContain("whoami");
      // The literal decodes to exactly what the bot sent.
      const received = runner.inputOf() as Record<string, unknown>;
      const replaced = Object.keys(input).filter((key) => input[key] !== sample.input[key]);
      expect(replaced.length).toBeGreaterThan(0);
      for (const key of replaced) expect(received[key]).toEqual(input[key]);
      expect(JSON.stringify(received)).toContain("rm -rf");
    });

    test("refuses unknown fields and missing required fields before any script runs", async () => {
      const runner = fakeRunner();
      const p = provider(app, runner);
      const sample = sampleFor(app, tool);
      const extra = await p
        .callTool(tool.name, { ...sample.input, script: "do shell script" })
        .catch((e) => e);
      expect(extra).toBeInstanceOf(AppGatewayError);
      expect(extra.code).toBe("invalid");
      expect(extra.message).toContain("does not take: script");
      const required = tool.input.required[0];
      if (required) {
        const { [required]: _gone, ...missing } = sample.input;
        const error = await p.callTool(tool.name, missing).catch((e) => e);
        expect(error.code).toBe("invalid");
        expect(error.message).toContain(`${required} is required`);
      }
      expect(runner.requests).toHaveLength(0);
    });

    test("a result of the wrong shape is an error, not data", async () => {
      const runner = fakeRunner(() => printed({ result: { surprise: true } }));
      const result = await provider(app, runner).callTool(tool.name, sampleFor(app, tool).input);
      expect(result.isError).toBe(true);
      expect(result.text).toBe(`${app.name} sent back data in a shape KivoBot did not expect.`);
    });

    if (tool.effect === "change") {
      test("is marked change, so the gateway starts it at Ask first", () => {
        expect(defaultLevelFor(tool.effect, tool.alwaysAsk)).toBe("ask_first");
      });
    } else {
      test("only reads", () => {
        expect(tool.alwaysAsk).toBeUndefined();
        expect(defaultLevelFor(tool.effect, tool.alwaysAsk)).toBe("always_allow");
      });
    }
  },
);

test("sending, deleting, and changing an event always ask (master plan 4.17), and nothing else", async () => {
  const always = ALL_TOOLS.filter(([, t]) => t.alwaysAsk).map(([a, t]) => `${a.id}.${t.name}`);
  expect(always).toEqual([
    "notes.delete_note",
    "reminders.delete_reminder",
    "calendar.change_event",
    "calendar.delete_event",
    "mail.send_mail",
    "messages.send_message",
  ]);
  for (const [app, tool] of ALL_TOOLS) {
    if (!tool.alwaysAsk) continue;
    expect(tool.effect).toBe("change");
    expect(tool.description).toContain("cannot be set to Always allow");
    const [listed] = (await provider(app).listTools()).filter((t) => t.name === tool.name);
    expect(listed?.alwaysAsk).toBe(true);
  }
});

test("every tool that changes something is marked change", () => {
  const reads = ALL_TOOLS.filter(([, t]) => t.effect === "read").map(
    ([a, t]) => `${a.id}.${t.name}`,
  );
  expect(reads).toEqual([
    "notes.search_notes",
    "notes.read_note",
    "reminders.list_reminders",
    "calendar.list_events",
    "contacts.look_up_person",
    "mail.search_mail",
    "mail.read_mail",
  ]);
});

test("Reminders, Calendar, and Messages tools state their limits", () => {
  for (const app of MAC_APPS) {
    for (const tool of app.tools) {
      if (app.id === "reminders" || app.id === "calendar") {
        expect(tool.description).toContain("basic and can be slow");
      }
      if (app.id === "messages") expect(tool.description).toContain("cannot read Messages history");
    }
  }
});

test("no script reads the Messages database or asks for Full Disk Access", () => {
  for (const app of MAC_APPS) {
    for (const tool of [...app.tools.map((t) => t.script), app.statusScript]) {
      const text = readFileSync(join(SCRIPTS_DIR, tool), "utf8");
      expect(text).not.toContain("chat.db");
      expect(text).not.toContain("Library/Messages");
      expect(text).not.toContain("doShellScript");
      expect(text).not.toContain("do shell script");
    }
  }
});

/** The sample input with hostile text in every free text field. */
function hostile(tool: MacTool, input: Record<string, unknown>): Record<string, unknown> {
  const out: Record<string, unknown> = { ...input };
  for (const [key, schema] of Object.entries(tool.input.properties)) {
    const value = hostileValue(schema);
    if (value !== undefined) out[key] = value;
  }
  return out;
}

function hostileValue(schema: Schema): unknown {
  if ("anyOf" in schema) return undefined;
  if (schema.type === "string") {
    if (schema.enum || schema.format === "date-time") return undefined;
    if (schema.format === "email") {
      // biome-ignore lint/suspicious/noTemplateCurlyInString: the text must reach the script as is.
      return "o'brien+$(rm${IFS}-rf${IFS}~)`whoami`@example.com";
    }
    return HOSTILE.slice(0, schema.maxLength ?? HOSTILE.length);
  }
  if (schema.type === "array") {
    const item = hostileValue(schema.items);
    return item === undefined ? undefined : [item];
  }
  return undefined;
}
