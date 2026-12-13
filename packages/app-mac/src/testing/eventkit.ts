// A fake EventKit helper for tests (T44). It answers each request with a function and
// records what it was asked, so no test reaches the user's calendars or reminders.

import type { HelperBuild, HelperPlan } from "../eventkit/build";
import { EventKitHelper, type HelperSource } from "../eventkit/helper";
import type { ScriptOutput, ScriptRunner } from "../runner";
import { printed } from "./index";

export interface FakeHelperCall {
  binary: string;
  op: string;
  input: Record<string, unknown>;
  timeoutMs: number;
}

export interface FakeEventKit {
  helper: EventKitHelper;
  source: HelperSource & { builds: number };
  /** The fake's runner, for a daemon that makes its own helper from these parts. */
  runner: (binary: string) => ScriptRunner;
  calls: FakeHelperCall[];
  /** The ops asked, in order. */
  ops(): string[];
}

/** What the fake answers: a reply object to print, or a whole process output. */
export type FakeAnswer = (
  call: FakeHelperCall,
) => unknown | ScriptOutput | Promise<unknown | ScriptOutput>;

/** The helper says macOS gave full access, and every other call returns `{}`. */
export const grantedAnswer: FakeAnswer = (call) =>
  call.op === "status" || call.op === "request_access"
    ? { result: { entity: call.input.entity, status: "granted" } }
    : { result: {} };

export function fakeEventKit(
  options: {
    answer?: FakeAnswer;
    build?: HelperBuild | (() => HelperBuild);
    plan?: HelperPlan;
    /** Whether the binary still matches its stamp. Left out: the check is skipped. */
    intact?: (binary: string) => boolean;
  } = {},
): FakeEventKit {
  const calls: FakeHelperCall[] = [];
  const answer = options.answer ?? grantedAnswer;
  const build = (): HelperBuild =>
    typeof options.build === "function"
      ? options.build()
      : (options.build ?? { ok: true, binary: "/fake/kivobot-eventkit", built: false, ms: 0 });
  const source = {
    builds: 0,
    plan(): HelperPlan {
      if (options.plan) return options.plan;
      const b = build();
      return b.ok ? { ok: true } : { ok: false, fallback: b.fallback };
    },
    async build() {
      source.builds += 1;
      return build();
    },
    ...(options.intact ? { intact: options.intact } : {}),
  };
  const runner = (binary: string): ScriptRunner => ({
    async run(request) {
      request.signal?.throwIfAborted();
      const parsed = JSON.parse(request.source) as { op: string; input: Record<string, unknown> };
      const call = { binary, op: parsed.op, input: parsed.input, timeoutMs: request.timeoutMs };
      calls.push(call);
      // Like the real runner, a stop ends the call even when the answer never comes.
      const reply = await new Promise<unknown>((resolve, reject) => {
        request.signal?.addEventListener("abort", () => reject(new Error("stopped")), {
          once: true,
        });
        Promise.resolve(answer(call)).then(resolve, reject);
      });
      return isOutput(reply) ? reply : printed(reply);
    },
  });
  const helper = new EventKitHelper({ source, runner });
  return { helper, source, runner, calls, ops: () => calls.map((c) => c.op) };
}

function isOutput(value: unknown): value is ScriptOutput {
  return typeof value === "object" && value !== null && "timedOut" in value && "stdout" in value;
}
