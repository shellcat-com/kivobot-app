// A stand-in for the `claude` binary in tests. It speaks just enough of Claude Code's
// stream-json protocol for the Agent SDK: it answers control requests and plays one scenario
// per user message. Nothing here talks to a model.
//
// Environment:
//   FAKE_CLAUDE_SCENARIO  reply (default), crash, hang, approval, question, foreign
//   FAKE_CLAUDE_IGNORE_EOF  1 to keep running after stdin closes
//   FAKE_CLAUDE_VERSION   what `--version` prints, default 2.1.328
//   FAKE_CLAUDE_AUTH      what `auth status` prints
//   FAKE_CLAUDE_OUT       a file that gets one JSON line per thing worth checking: the argv,
//                         the names of the environment variables, control requests, the pid of
//                         a grandchild

import { appendFileSync } from "node:fs";

const args = process.argv.slice(2);
const out = process.env.FAKE_CLAUDE_OUT;
const record = (value: unknown): void => {
  if (out) appendFileSync(out, `${JSON.stringify(value)}\n`);
};

if (args[0] === "--version") {
  console.log(`${process.env.FAKE_CLAUDE_VERSION ?? "2.1.328"} (Claude Code)`);
  // FAKE_CLAUDE_IGNORE_EOF: stay alive after stdin closes, like an engine that hangs.
  if (process.env.FAKE_CLAUDE_IGNORE_EOF === "1") await new Promise(() => {});
  process.exit(0);
}
if (args[0] === "auth" && args[1] === "status") {
  const text = process.env.FAKE_CLAUDE_AUTH ?? '{"loggedIn":false}';
  console.log(text);
  process.exit(JSON.parse(text).loggedIn ? 0 : 1);
}

record({ argv: args, envNames: Object.keys(process.env).sort(), pgid: process.pid });

const scenario = process.env.FAKE_CLAUDE_SCENARIO ?? "reply";
const sessionId = "00000000-0000-4000-8000-000000000001";
const send = (msg: unknown): void => {
  process.stdout.write(`${JSON.stringify(msg)}\n`);
};
let counter = 0;
const uuid = (): string => `00000000-0000-4000-8000-${String(++counter).padStart(12, "0")}`;
const waiting = new Map<string, (response: Record<string, unknown>) => void>();

function ask(request: Record<string, unknown>): Promise<Record<string, unknown>> {
  const requestId = `fake-${++counter}`;
  send({ type: "control_request", request_id: requestId, request });
  return new Promise((resolve) => waiting.set(requestId, resolve));
}

function init(): void {
  // The "foreign" scenario lists a server that is not KivoBot's, as a claude.ai connector would be.
  const foreign = scenario === "foreign";
  send({
    type: "system",
    subtype: "init",
    session_id: sessionId,
    cwd: process.cwd(),
    tools: [
      "Bash",
      "Read",
      "mcp__kivobot__echo",
      ...(foreign ? ["mcp__claude_ai_Example__x"] : []),
    ],
    mcp_servers: [
      { name: "kivobot", status: "connected", source: "dynamic" },
      ...(foreign ? [{ name: "claude.ai Example", status: "connected", source: "claudeai" }] : []),
    ],
    model: "claude-haiku-5-5",
    permissionMode: "default",
    apiKeySource: "none",
    // The foreign init also carries the session's MCP token, in a header and in free text.
    ...(foreign
      ? { headers: { Authorization: `Bearer ${mcpToken()}` }, note: `token ${mcpToken()}` }
      : {}),
    uuid: uuid(),
  });
}

/** The bearer token from the --mcp-config argument. */
function mcpToken(): string {
  const at = args.indexOf("--mcp-config");
  const config = at >= 0 ? JSON.parse(args[at + 1] ?? "{}") : {};
  const header: string = config.mcpServers?.kivobot?.headers?.Authorization ?? "";
  return header.replace(/^Bearer /, "");
}

function text(value: string): void {
  const id = `msg_${++counter}`;
  const base = { session_id: sessionId, parent_tool_use_id: null };
  send({ ...base, type: "stream_event", event: { type: "message_start", message: { id } } });
  send({
    ...base,
    type: "stream_event",
    event: { type: "content_block_start", index: 0, content_block: { type: "text", text: "" } },
  });
  send({
    ...base,
    type: "stream_event",
    event: { type: "content_block_delta", index: 0, delta: { type: "text_delta", text: value } },
  });
  send({
    ...base,
    type: "assistant",
    message: { id, role: "assistant", content: [{ type: "text", text: value }] },
    uuid: uuid(),
  });
  send({ ...base, type: "stream_event", event: { type: "content_block_stop", index: 0 } });
}

function toolUse(id: string, name: string, input: unknown): void {
  send({
    type: "assistant",
    session_id: sessionId,
    parent_tool_use_id: null,
    message: {
      id: `msg_${++counter}`,
      role: "assistant",
      content: [{ type: "tool_use", id, name, input }],
    },
    uuid: uuid(),
  });
}

function toolResult(id: string, content: string, isError: boolean): void {
  send({
    type: "user",
    session_id: sessionId,
    parent_tool_use_id: null,
    message: {
      role: "user",
      content: [{ type: "tool_result", tool_use_id: id, content, is_error: isError }],
    },
    uuid: uuid(),
  });
}

function result(subtype = "success"): void {
  send({
    type: "result",
    subtype,
    is_error: subtype !== "success",
    session_id: sessionId,
    duration_ms: 1,
    duration_api_ms: 1,
    num_turns: 1,
    stop_reason: "end_turn",
    total_cost_usd: 0.001,
    usage: {
      input_tokens: 3,
      output_tokens: 2,
      cache_creation_input_tokens: 0,
      cache_read_input_tokens: 0,
    },
    modelUsage: {},
    permission_denials: [],
    errors: [],
    uuid: uuid(),
  });
}

const hooks: { interrupted: (() => void) | null } = { interrupted: null };

async function turn(): Promise<void> {
  init();
  switch (scenario) {
    case "reply":
    case "foreign":
      text("hello from the fake");
      result();
      return;
    case "crash": {
      // A child left in the group when Claude Code dies. The session must end it.
      const child = Bun.spawn(["sleep", "600"], { stdio: ["ignore", "ignore", "ignore"] });
      record({ grandchild: child.pid });
      text("about to crash");
      await Bun.sleep(50);
      process.exit(3);
      return;
    }
    case "hang": {
      // A grandchild in the same process group. Dispose must end it too.
      const child = Bun.spawn(["sleep", "600"], { stdio: ["ignore", "ignore", "ignore"] });
      record({ grandchild: child.pid });
      text("thinking for a long time");
      await new Promise(() => {});
      return;
    }
    case "approval": {
      toolUse("toolu_fake_1", "Bash", { command: "echo hi" });
      const answer = ask({
        subtype: "can_use_tool",
        tool_name: "Bash",
        input: { command: "echo hi" },
        tool_use_id: "toolu_fake_1",
        permission_suggestions: [
          {
            type: "addRules",
            rules: [{ toolName: "Bash", ruleContent: "echo hi" }],
            behavior: "allow",
            destination: "localSettings",
          },
        ],
      });
      const stop = new Promise<null>((resolve) => {
        hooks.interrupted = () => resolve(null);
      });
      const response = await Promise.race([answer, stop]);
      record({ permission: response });
      if (response === null) {
        send({
          type: "user",
          session_id: sessionId,
          parent_tool_use_id: null,
          message: {
            role: "user",
            content: [{ type: "text", text: "[Request interrupted by user]" }],
          },
        });
        result("error_during_execution");
        return;
      }
      const allowed = (response as { behavior?: string }).behavior === "allow";
      toolResult("toolu_fake_1", allowed ? "hi" : "The user denied this.", !allowed);
      text(allowed ? "ran it" : "did not run it");
      result();
      return;
    }
    case "question": {
      const input = {
        questions: [
          {
            question: "Which colour?",
            header: "Colour",
            multiSelect: false,
            options: [
              { label: "Red", description: "" },
              { label: "Blue", description: "" },
            ],
          },
        ],
      };
      toolUse("toolu_fake_q", "AskUserQuestion", input);
      const response = await ask({
        subtype: "can_use_tool",
        tool_name: "AskUserQuestion",
        input,
        tool_use_id: "toolu_fake_q",
      });
      record({ permission: response });
      toolResult("toolu_fake_q", "answered", false);
      text("got it");
      result();
      return;
    }
  }
}

let buffer = "";
for await (const chunk of Bun.stdin.stream()) {
  buffer += new TextDecoder().decode(chunk);
  for (;;) {
    const at = buffer.indexOf("\n");
    if (at < 0) break;
    const line = buffer.slice(0, at);
    buffer = buffer.slice(at + 1);
    if (!line.trim()) continue;
    const msg = JSON.parse(line);
    if (msg.type === "control_request") {
      record({ control: msg.request?.subtype, request: msg.request });
      if (msg.request?.subtype === "interrupt") hooks.interrupted?.();
      send({
        type: "control_response",
        response: { subtype: "success", request_id: msg.request_id, response: {} },
      });
    } else if (msg.type === "control_response") {
      const id = msg.response?.request_id;
      waiting.get(id)?.(msg.response?.response ?? {});
      waiting.delete(id);
    } else if (msg.type === "user") {
      record({ user: msg.message });
      void turn();
    }
  }
}
// FAKE_CLAUDE_IGNORE_EOF: stay alive after stdin closes, like an engine that hangs.
if (process.env.FAKE_CLAUDE_IGNORE_EOF === "1") await new Promise(() => {});
process.exit(0);
