// A scripted ACP agent for tests. It speaks ACP version 1 over stdio, one JSON object per line.
//   FAKE_ACP_SCENARIO  what a prompt does: plain, permission, cancel, exit, slow
//   FAKE_ACP_AUTH      "" (no sign-in needed), "once" (needs `authenticate` first), "never"
//   FAKE_ACP_VERSION   the protocol version to answer with (default 1)
//   FAKE_ACP_OUT       a file that gets one JSON record per line: what the agent saw
//   FAKE_MCP_STATUS    JSON {name: status} served on GET /mcp when started with --port, the
//                      way `opencode acp` does. A name set to `enabled: false` in
//                      OPENCODE_CONFIG_CONTENT is reported as "disabled", unless
//                      FAKE_MCP_IGNORE_DISABLE=1.
//   FAKE_MCP_PROJECT   JSON {name: status} added only in a bot's folder, not in the discovery run
//   FAKE_MCP_DISCOVERY_FAIL  "1": the discovery run exits at once
//   FAKE_ACP_IMAGES    "1": its prompts take images (promptCapabilities.image)

import { appendFileSync } from "node:fs";
import { createLineSplitter } from "@kivobot/engine-kit/process";

//   FAKE_ACP_VERSION_TEXT  what --version prints (default "fake-acp 0.0.1")
//   FAKE_OPENCODE_MODELS   comma-separated ids that `models` prints, the way `opencode models`
//                          does (default: two free models and one paid one)

if (process.argv.includes("--version")) {
  console.log(process.env.FAKE_ACP_VERSION_TEXT ?? "fake-acp 0.0.1");
  process.exit(0);
}

if (process.argv[2] === "models") {
  const ids = (
    process.env.FAKE_OPENCODE_MODELS ??
    "opencode/deepseek-v4.1-flash-free,opencode/big-pickle,anthropic/claude-sonnet-5-5"
  )
    .split(",")
    .map((id) => id.trim())
    .filter(Boolean);
  for (const id of ids) console.log(id);
  process.exit(0);
}

const out = process.env.FAKE_ACP_OUT;
const record = (value: unknown): void => {
  if (out) appendFileSync(out, `${JSON.stringify(value)}\n`);
};

const scenario = process.env.FAKE_ACP_SCENARIO ?? "plain";
const authMode = process.env.FAKE_ACP_AUTH ?? "";
const version = Number(process.env.FAKE_ACP_VERSION ?? "1");
let authenticated = authMode === "";

// Every OPENCODE_ variable the agent got, except the config and the password, which are
// recorded on their own or not at all.
const opencodeEnv = Object.fromEntries(
  Object.entries(process.env)
    .filter(([name]) => name.startsWith("OPENCODE_"))
    .filter(([name]) => name !== "OPENCODE_CONFIG_CONTENT" && name !== "OPENCODE_SERVER_PASSWORD"),
);
record({
  start: {
    argv: process.argv.slice(2),
    cwd: process.cwd(),
    goose: process.env.GOOSE_MODE ?? null,
    config: process.env.OPENCODE_CONFIG_CONTENT ?? null,
    env: opencodeEnv,
    hasPassword: Boolean(process.env.OPENCODE_SERVER_PASSWORD),
    pid: process.pid,
  },
});

// ---- The local server that `opencode acp --port` runs ----

const portAt = process.argv.indexOf("--port");
if (portAt >= 0) {
  const port = Number(process.argv[portAt + 1]);
  const password = process.env.OPENCODE_SERVER_PASSWORD ?? "";
  const statuses = JSON.parse(process.env.FAKE_MCP_STATUS ?? '{"kivobot":"connected"}') as Record<
    string,
    string
  >;
  const config = JSON.parse(process.env.OPENCODE_CONFIG_CONTENT ?? "{}") as {
    mcp?: Record<string, { enabled?: boolean }>;
  };
  // The adapter's discovery run uses an empty folder named kivo-opencode-mcp-*.
  const cwdArg = process.argv[process.argv.indexOf("--cwd") + 1] ?? "";
  const discovery = cwdArg.includes("kivo-opencode-mcp-");
  if (discovery && process.env.FAKE_MCP_DISCOVERY_FAIL === "1") process.exit(4);
  if (!discovery) {
    Object.assign(statuses, JSON.parse(process.env.FAKE_MCP_PROJECT ?? "{}") as object);
  }
  for (const [name, entry] of Object.entries(config.mcp ?? {})) {
    if (process.env.FAKE_MCP_IGNORE_DISABLE === "1") break;
    if (entry.enabled === false && name in statuses) statuses[name] = "disabled";
  }
  Bun.serve({
    port,
    hostname: "127.0.0.1",
    fetch(req) {
      const expected = `Basic ${btoa(`opencode:${password}`)}`;
      if (password && req.headers.get("authorization") !== expected) {
        return new Response("unauthorized", { status: 401 });
      }
      const url = new URL(req.url);
      if (url.pathname === "/mcp") {
        return Response.json(
          Object.fromEntries(Object.entries(statuses).map(([n, s]) => [n, { status: s }])),
        );
      }
      return new Response("not found", { status: 404 });
    },
  });
}

// ---- ACP ----

const send = (msg: unknown): void => {
  process.stdout.write(`${JSON.stringify(msg)}\n`);
};
const update = (sessionId: string, u: unknown): void =>
  send({ jsonrpc: "2.0", method: "session/update", params: { sessionId, update: u } });

let nextId = 100;
const waiting = new Map<number, (result: unknown) => void>();
const request = (method: string, params: unknown): Promise<unknown> => {
  const id = nextId++;
  send({ jsonrpc: "2.0", id, method, params });
  return new Promise((resolve) => waiting.set(id, resolve));
};

let cancelWaiter: (() => void) | null = null;
const SESSION = "ses_fake_1";

async function onRequest(id: number | string, method: string, params: Record<string, unknown>) {
  const reply = (result: unknown) => send({ jsonrpc: "2.0", id, result });
  const fail = (code: number, message: string) =>
    send({ jsonrpc: "2.0", id, error: { code, message } });
  switch (method) {
    case "initialize":
      return reply({
        protocolVersion: version,
        agentCapabilities: {
          loadSession: true,
          mcpCapabilities: { http: true, sse: false },
          promptCapabilities: {
            embeddedContext: false,
            image: process.env.FAKE_ACP_IMAGES === "1",
          },
        },
        authMethods: [{ id: "fake-login", name: "Fake login", description: "Run fake login" }],
        agentInfo: { name: "Fake", version: "0.0.1" },
      });
    case "authenticate":
      if (authMode === "once" && params.methodId === "fake-login") authenticated = true;
      return reply({});
    case "session/new":
      {
        // Names and kinds only: a server's headers hold the MCP token.
        const servers = (params.mcpServers as Array<{ name: string; type?: string }>) ?? [];
        const meta = params._meta as
          | { enabledExtensions?: Array<Record<string, unknown>> }
          | undefined;
        record({
          newSession: {
            cwd: params.cwd,
            servers: servers.map((x) => `${x.type ?? "stdio"}:${x.name}`),
            extensions:
              meta?.enabledExtensions?.map(
                (x) => `${String(x.type)}:${String((x.server as { name?: string })?.name)}`,
              ) ?? null,
          },
        });
      }
      if (!authenticated) return fail(-32000, "Authentication required");
      return reply({
        sessionId: SESSION,
        configOptions: [
          {
            id: "model",
            name: "Model",
            category: "model",
            type: "select",
            currentValue: "fake/a",
            options: [
              { value: "fake/a", name: "A" },
              { value: "fake/b", name: "B" },
            ],
          },
          {
            id: "effort",
            name: "Effort",
            category: "thought_level",
            type: "select",
            currentValue: "default",
            options: [
              { value: "default", name: "Default" },
              { value: "low", name: "Low" },
            ],
          },
        ],
      });
    case "session/load":
      if (!authenticated) return fail(-32000, "Authentication required");
      if (params.sessionId !== SESSION) return fail(-32002, "Session not found");
      update(SESSION, {
        sessionUpdate: "user_message_chunk",
        content: { type: "text", text: "old question" },
      });
      update(SESSION, {
        sessionUpdate: "agent_message_chunk",
        content: { type: "text", text: "old answer" },
      });
      return reply({ configOptions: [] });
    case "session/set_config_option":
      return reply({ configOptions: [] });
    case "session/prompt":
      return runPrompt(params, reply);
    default:
      return fail(-32601, `Method not found: ${method}`);
  }
}

async function runPrompt(params: Record<string, unknown>, reply: (r: unknown) => void) {
  const sessionId = String(params.sessionId);
  const usage = { inputTokens: 10, outputTokens: 2, totalTokens: 12 };
  const text = (t: string) =>
    update(sessionId, {
      sessionUpdate: "agent_message_chunk",
      messageId: "m1",
      content: { type: "text", text: t },
    });
  switch (scenario) {
    case "permission": {
      update(sessionId, {
        sessionUpdate: "tool_call",
        toolCallId: "call_1",
        title: "bash",
        kind: "execute",
        status: "pending",
        rawInput: {},
      });
      update(sessionId, {
        sessionUpdate: "tool_call_update",
        toolCallId: "call_1",
        title: "touch probe.txt",
        kind: "execute",
        status: "in_progress",
        rawInput: { command: "touch probe.txt" },
      });
      const answer = (await request("session/request_permission", {
        sessionId,
        toolCall: {
          toolCallId: "call_1",
          title: "touch probe.txt",
          kind: "execute",
          status: "pending",
          rawInput: { command: "touch probe.txt" },
        },
        options: [
          { optionId: "once", kind: "allow_once", name: "Allow once" },
          { optionId: "always", kind: "allow_always", name: "Always allow" },
          { optionId: "reject", kind: "reject_once", name: "Reject" },
        ],
      })) as { outcome?: { outcome?: string; optionId?: string } };
      record({ permissionAnswer: answer });
      if (answer.outcome?.outcome === "cancelled") {
        return reply({ stopReason: "cancelled", usage });
      }
      const allowed = answer.outcome?.optionId === "once" || answer.outcome?.optionId === "always";
      update(sessionId, {
        sessionUpdate: "tool_call_update",
        toolCallId: "call_1",
        status: allowed ? "completed" : "failed",
        content: [
          { type: "content", content: { type: "text", text: allowed ? "done" : "rejected" } },
        ],
      });
      text(allowed ? "ran it" : "did not run it");
      return reply({ stopReason: "end_turn", usage });
    }
    case "move": {
      // A move from inside the bot's folder to /tmp: the request names both paths.
      const from = `${process.cwd()}/a.txt`;
      const answer = (await request("session/request_permission", {
        sessionId,
        toolCall: {
          toolCallId: "call_1",
          title: "Move a.txt",
          kind: "move",
          status: "pending",
          locations: [{ path: from }],
          rawInput: { path: from, destination: "/tmp/kivo-moved.txt" },
        },
        options: [
          { optionId: "once", kind: "allow_once", name: "Allow once" },
          { optionId: "reject", kind: "reject_once", name: "Reject" },
        ],
      })) as { outcome?: { outcome?: string; optionId?: string } };
      record({ permissionAnswer: answer });
      return reply({ stopReason: "end_turn", usage });
    }
    case "cancel": {
      text("1\n2\n");
      await new Promise<void>((resolve) => {
        cancelWaiter = resolve;
      });
      text("3\n");
      return reply({ stopReason: "cancelled", usage });
    }
    case "exit": {
      text("partial");
      const child = Bun.spawn(["sleep", "60"], { stdout: "ignore", stderr: "ignore" });
      record({ child: child.pid });
      await Bun.sleep(100);
      process.exit(3);
      return;
    }
    case "slow": {
      text("thinking");
      await Bun.sleep(60_000);
      return reply({ stopReason: "end_turn", usage });
    }
    default:
      text("hello");
      return reply({ stopReason: "end_turn", usage });
  }
}

const splitter = createLineSplitter();
const handle = (line: string): void => {
  if (!line.trim()) return;
  const msg = JSON.parse(line) as {
    id?: number | string;
    method?: string;
    params?: Record<string, unknown>;
    result?: unknown;
  };
  record({ in: msg });
  if (msg.method && msg.id !== undefined) {
    void onRequest(msg.id, msg.method, msg.params ?? {});
  } else if (msg.method === "session/cancel") {
    cancelWaiter?.();
  } else if (msg.method === undefined && typeof msg.id === "number") {
    waiting.get(msg.id)?.(msg.result);
    waiting.delete(msg.id);
  }
};
for await (const chunk of Bun.stdin.stream()) {
  for (const line of splitter.push(chunk)) handle(line);
}
for (const line of splitter.end()) handle(line);
process.exit(0);
