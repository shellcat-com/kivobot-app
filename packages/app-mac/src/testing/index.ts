// A fake ScriptRunner for tests. It records each request and answers with a function, so
// no test talks to a real app.

import { inputIn } from "../provider";
import type { ScriptOutput, ScriptRequest, ScriptRunner } from "../runner";

export interface FakeRunner extends ScriptRunner {
  readonly requests: ScriptRequest[];
  /** The input the script got: the string literal in its input line, parsed. */
  inputOf(index?: number): unknown;
}

/** Answers every run with `answer`. By default the script prints `{ "result": {} }`. */
export function fakeRunner(
  answer: (request: ScriptRequest) => ScriptOutput | Promise<ScriptOutput> = () =>
    printed({ result: {} }),
): FakeRunner {
  const requests: ScriptRequest[] = [];
  return {
    requests,
    async run(request) {
      requests.push(request);
      return answer(request);
    },
    inputOf(index = requests.length - 1) {
      const request = requests[index];
      if (!request) throw new Error(`no request ${index}`);
      return inputIn(request.source);
    },
  };
}

/** What a script prints for a reply object, as osascript would. */
export function printed(reply: unknown): ScriptOutput {
  return { stdout: `${JSON.stringify(reply)}\n`, stderr: "", exitCode: 0, timedOut: false };
}

/** A run that the runner stopped at its time limit. */
export function timedOut(): ScriptOutput {
  return { stdout: "", stderr: "", exitCode: null, timedOut: true };
}

/** osascript failing before the script could catch it, such as a refused Apple event. */
export function osascriptError(message: string, number: number): ScriptOutput {
  return {
    stdout: "",
    stderr: `execution error: Error: ${message} (${number})\n`,
    exitCode: 1,
    timedOut: false,
  };
}

export {
  type FakeAnswer,
  type FakeEventKit,
  type FakeHelperCall,
  fakeEventKit,
  grantedAnswer,
} from "./eventkit";
