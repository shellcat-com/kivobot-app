// One AppProvider per Mac app (master plan 4.17). Each tool runs one script file through a
// ScriptRunner. The bot's values reach the script as one string literal on standard input
// (see inputLine), never as code and never as a process argument.

import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import {
  type AppCallResult,
  AppGatewayError,
  type AppProvider,
  type AppToolDescriptor,
  type ProviderStatus,
  textResult,
} from "@kivobot/app-gateway";
import { resourcePath } from "@kivobot/engine-kit/app-bundle";
import {
  failureKind,
  permissionMessage,
  responsibleApp,
  type ScriptFailureKind,
  shortReason,
} from "./errors";
import { osascriptRunner, refusingRunner, type ScriptOutput, type ScriptRunner } from "./runner";
import { check, localDateTime, toJsonSchema, withDefaults } from "./schema";
import type { MacApp, MacTool } from "./spec";

/** The time limit for one tool call (packet T21). */
export const CALL_TIMEOUT_MS = 20_000;

/**
 * The time limit for `status()`. It runs when the user presses Connect, which is when macOS
 * shows its permission prompt, so it leaves the user time to answer it.
 */
export const STATUS_TIMEOUT_MS = 60_000;

/** In the self-contained app the scripts ship in its resources folder (T53). */
export const SCRIPTS_DIR = resourcePath("mac-scripts") ?? join(import.meta.dir, "scripts");

export interface MacProviderOptions {
  /** Default: osascript, except under `bun test` without `KIVO_LIVE_MAC=1`. */
  runner?: ScriptRunner;
  callTimeoutMs?: number;
  statusTimeoutMs?: number;
  /** The app macOS blames for KivoBot's requests. Default: found from the parent processes. */
  responsibleApp?: () => string | null;
  /** Default: `process.platform`. */
  platform?: string;
  /** Default: the bundle exists on disk. */
  appExists?: (bundle: string) => boolean;
}

/** The runner to use when none is given. Tests never reach a real app by default. */
export function defaultRunner(): ScriptRunner {
  const underTest = process.env.NODE_ENV === "test";
  return underTest && process.env.KIVO_LIVE_MAC !== "1" ? refusingRunner() : osascriptRunner();
}

const bodies = new Map<string, string>();

/** The shared helpers every script starts with. */
export function libSource(): string {
  return scriptBody("lib.js");
}

/** A script file's own text, without the helpers. */
export function scriptBody(file: string): string {
  const cached = bodies.get(file);
  if (cached !== undefined) return cached;
  const body = readFileSync(join(SCRIPTS_DIR, file), "utf8");
  bodies.set(file, body);
  return body;
}

/**
 * The one line that hands the input to the script. The JSON text becomes a single JavaScript
 * string literal through JSON.stringify, so it is data and can never run as code. lib.js
 * parses it. The input goes in on standard input with the script, so it never shows in the
 * process list.
 */
export function inputLine(input: Record<string, unknown>): string {
  return `var KIVO_INPUT_JSON = ${JSON.stringify(JSON.stringify(input))};`;
}

/** The text that runs for a script file: the helpers, the input line, then the file. */
export function scriptSource(file: string, input: Record<string, unknown> = {}): string {
  return `${libSource()}\n${inputLine(input)}\n${scriptBody(file)}`;
}

/**
 * The input inside a script's text, for tests. Throws unless the input line is exactly one
 * string literal and nothing else.
 */
export function inputIn(source: string): unknown {
  const lines = source.split("\n").filter((l) => l.startsWith("var KIVO_INPUT_JSON = "));
  if (lines.length !== 1) throw new Error(`expected one input line, found ${lines.length}`);
  const match = /^var KIVO_INPUT_JSON = ("(?:[^"\\\n\r]|\\.)*");$/.exec(lines[0] ?? "");
  if (!match?.[1]) throw new Error("the input line is not one string literal");
  return JSON.parse(JSON.parse(match[1]) as string);
}

/** What a script prints: a result, a problem it found itself, or a failure it caught. */
type ScriptReply =
  | { result: Record<string, unknown> }
  | { problem: string }
  | { failure: { number: number | null; message: string } };

export class MacAppProvider implements AppProvider {
  readonly id: string;
  private readonly runner: ScriptRunner;
  private readonly running = new Set<AbortController>();
  private blamed: string | null | undefined;

  constructor(
    readonly app: MacApp,
    private readonly options: MacProviderOptions = {},
  ) {
    this.id = app.id;
    this.runner = options.runner ?? defaultRunner();
  }

  async listTools(): Promise<AppToolDescriptor[]> {
    return this.app.tools.map((tool) => ({
      name: tool.name,
      title: tool.title,
      description: tool.description,
      inputSchema: toJsonSchema(tool.input),
      effect: tool.effect,
      ...(tool.alwaysAsk ? { alwaysAsk: true } : {}),
    }));
  }

  async status(): Promise<ProviderStatus> {
    const name = this.app.name;
    const unavailable = this.unavailable();
    if (unavailable) return { state: "not_available", message: unavailable };
    let output: ScriptOutput;
    try {
      output = await this.run(this.app.statusScript, {}, this.statusTimeoutMs());
    } catch {
      return { state: "not_available", message: `KivoBot could not start a script for ${name}.` };
    }
    if (output.timedOut) {
      return {
        state: "needs_permission",
        message:
          `${name} did not answer. If macOS shows a prompt about controlling ${name}, ` +
          `choose Allow, then press Connect again.`,
      };
    }
    const reply = parseReply(output);
    if (reply === null || "failure" in reply) {
      const failure = reply && "failure" in reply ? reply.failure : null;
      const kind = failure
        ? failureKind(failure.number, failure.message)
        : failureKind(null, output.stderr);
      if (kind === "permission") {
        return { state: "needs_permission", message: permissionMessage(name, this.blamedApp()) };
      }
      const reason = shortReason(failure?.message ?? output.stderr);
      return {
        state: "not_available",
        message: reason
          ? `KivoBot could not reach ${name}: ${reason}`
          : `KivoBot could not reach ${name}.`,
      };
    }
    if ("problem" in reply) return { state: "not_available", message: reply.problem };
    const problem = this.app.statusProblem?.(reply.result) ?? null;
    return problem ? { state: "not_available", message: problem } : { state: "ready" };
  }

  async callTool(
    name: string,
    args: Record<string, unknown>,
    options: { signal?: AbortSignal } = {},
  ): Promise<AppCallResult> {
    const tool = this.app.tools.find((t) => t.name === name);
    if (!tool)
      throw new AppGatewayError("not_found", `${this.app.name} has no tool named ${name}.`);
    const input = prepareInput(tool, args);
    const unavailable = this.unavailable();
    if (unavailable) throw new AppGatewayError("not_available", unavailable);

    const output = await this.run(tool.script, input, this.callTimeoutMs(), options.signal);
    if (output.timedOut) throw this.timeoutError(tool);
    const reply = parseReply(output);
    if (reply === null) {
      if (output.exitCode !== 0)
        return this.failed(tool, failureKind(null, output.stderr), output.stderr);
      return textResult(`${this.app.name} sent back something KivoBot could not read.`, true);
    }
    if ("problem" in reply) return textResult(reply.problem, true);
    if ("failure" in reply) {
      const { number, message } = reply.failure;
      return this.failed(tool, failureKind(number, message), message);
    }
    if (check(tool.output, reply.result, "result") !== null) {
      return textResult(`${this.app.name} sent back data in a shape KivoBot did not expect.`, true);
    }
    const text = JSON.stringify(reply.result, null, 2);
    return {
      isError: false,
      content: [{ type: "text", text }],
      structuredContent: reply.result,
      text,
    };
  }

  /**
   * Runs a script that only reads, outside the tool list, such as the lookup for an approval
   * card (T44). Returns its result, or null for anything else. Never throws.
   */
  async lookUp(
    script: string,
    input: Record<string, unknown>,
    timeoutMs = CALL_TIMEOUT_MS,
  ): Promise<Record<string, unknown> | null> {
    if (this.unavailable()) return null;
    try {
      const reply = parseReply(await this.run(script, input, timeoutMs));
      return reply && "result" in reply ? reply.result : null;
    } catch {
      return null;
    }
  }

  /** Stops the scripts that are running. The provider can be used again afterwards. */
  async close(): Promise<void> {
    for (const controller of this.running) controller.abort();
    this.running.clear();
  }

  // ---- inside ----

  private unavailable(): string | null {
    const platform = this.options.platform ?? process.platform;
    if (platform !== "darwin") return `${this.app.name} on this Mac works only on macOS.`;
    const exists = this.options.appExists ?? existsSync;
    if (!exists(this.app.bundle)) return `${this.app.name} is not on this Mac.`;
    return null;
  }

  private async run(
    script: string,
    input: Record<string, unknown>,
    timeoutMs: number,
    signal?: AbortSignal,
  ): Promise<ScriptOutput> {
    const controller = new AbortController();
    const onAbort = () => controller.abort(signal?.reason);
    if (signal?.aborted) controller.abort(signal.reason);
    signal?.addEventListener("abort", onAbort, { once: true });
    this.running.add(controller);
    try {
      return await this.runner.run({
        source: scriptSource(script, input),
        timeoutMs,
        signal: controller.signal,
      });
    } catch (error) {
      if (controller.signal.aborted) {
        throw new AppGatewayError("refused", `The call to ${this.app.name} was stopped.`);
      }
      throw error;
    } finally {
      this.running.delete(controller);
      signal?.removeEventListener("abort", onAbort);
    }
  }

  private failed(tool: MacTool, kind: ScriptFailureKind, message: string): AppCallResult {
    const name = this.app.name;
    switch (kind) {
      case "permission":
        throw new AppGatewayError("refused", permissionMessage(name, this.blamedApp()));
      case "timeout":
        throw this.timeoutError(tool);
      case "not_running":
        return textResult(`${name} is not running and macOS could not open it.`, true);
      case "not_found":
        return textResult(`${name} could not find that item. It may have been deleted.`, true);
      case "other": {
        const reason = shortReason(message);
        return textResult(
          reason ? `${name} could not do that: ${reason}` : `${name} could not do that.`,
          true,
        );
      }
    }
  }

  private timeoutError(tool: MacTool): AppGatewayError {
    const seconds = Math.round(this.callTimeoutMs() / 1000);
    const parts = [`${this.app.name} did not answer within ${seconds} seconds.`];
    if (this.app.slowNote) parts.push(this.app.slowNote);
    if (tool.effect === "change") {
      parts.push(`The change may still happen. Check ${this.app.name} before you try again.`);
    }
    return new AppGatewayError("timeout", parts.join(" "));
  }

  private blamedApp(): string | null {
    if (this.blamed === undefined) {
      try {
        this.blamed = (this.options.responsibleApp ?? responsibleApp)();
      } catch {
        this.blamed = null;
      }
    }
    return this.blamed;
  }

  private callTimeoutMs(): number {
    return this.options.callTimeoutMs ?? this.app.callTimeoutMs ?? CALL_TIMEOUT_MS;
  }

  private statusTimeoutMs(): number {
    return this.options.statusTimeoutMs ?? STATUS_TIMEOUT_MS;
  }
}

/** Checks the bot's input against the tool's schema, fills defaults, and fixes bare dates. */
export function prepareInput(
  tool: MacTool,
  args: Record<string, unknown>,
): Record<string, unknown> {
  const problem = check(tool.input, args);
  if (problem) throw new AppGatewayError("invalid", `${tool.title}: ${problem}`);
  const input = withDefaults(tool.input, args);
  for (const field of tool.dateFields ?? []) {
    const value = input[field];
    if (typeof value === "string") input[field] = localDateTime(value);
  }
  const ruleProblem = tool.rule?.(input) ?? null;
  if (ruleProblem) throw new AppGatewayError("invalid", `${tool.title}: ${ruleProblem}`);
  return input;
}

function parseReply(output: ScriptOutput): ScriptReply | null {
  const text = output.stdout.trim();
  if (!text) return null;
  let value: unknown;
  try {
    value = JSON.parse(text);
  } catch {
    return null;
  }
  if (typeof value !== "object" || value === null) return null;
  const reply = value as Record<string, unknown>;
  if (typeof reply.problem === "string") return { problem: reply.problem };
  if (typeof reply.failure === "object" && reply.failure !== null) {
    const failure = reply.failure as Record<string, unknown>;
    return {
      failure: {
        number: typeof failure.number === "number" ? failure.number : null,
        message: typeof failure.message === "string" ? failure.message : "",
      },
    };
  }
  if (typeof reply.result === "object" && reply.result !== null && !Array.isArray(reply.result)) {
    return { result: reply.result as Record<string, unknown> };
  }
  return null;
}
