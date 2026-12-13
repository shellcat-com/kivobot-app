// A stand-in for `codex app-server`, for the session tests. Run as:
//   bun fake-app-server.ts app-server
// It speaks the same newline-delimited JSON-RPC. What it does in a turn depends on the
// first word of the user's text. Every message it reads goes to the file in FAKE_LOG, one
// JSON object per line, after a first line that says which API-key variables it saw.

import { appendFileSync } from "node:fs";

/** Whatever JSON.parse gives: the fake reads loose JSON on purpose. */
type Json = ReturnType<typeof JSON.parse>;
type Msg = { id?: number | string; method?: string; params?: Json; result?: Json; error?: Json };

const log = process.env.FAKE_LOG;
const record = (entry: unknown) => {
  if (log) appendFileSync(log, `${JSON.stringify(entry)}\n`);
};
record({
  env: Object.fromEntries(
    ["OPENAI_API_KEY", "CODEX_API_KEY", "ANTHROPIC_API_KEY", "KEEP_ME"].map((k) => [
      k,
      process.env[k] ?? null,
    ]),
  ),
  argv: process.argv.slice(2),
  pid: process.pid,
});

const out = (msg: Msg): void => {
  process.stdout.write(`${JSON.stringify(msg)}\n`);
};
const waiting = new Map<number | string, (msg: Msg) => void>();
let serverId = 100;
const ask = (method: string, params: unknown): Promise<Msg> =>
  new Promise((resolve) => {
    const id = serverId++;
    waiting.set(id, resolve);
    out({ id, method, params });
  });

const THREAD = "thr-fake";
/** The servers of the fake user's config, plus the one KivoBot adds. */
const CONFIG_SERVERS = new Set(["github", "kivobot"]);
/** A server the user added after KivoBot's list was made. Discovery lists it. */
const ADDED = process.env.FAKE_ADDED_SERVER;
/** A server that runs but that discovery does not list, as from a project's own config. */
const HIDDEN = process.env.FAKE_HIDDEN_SERVER;
/** A server discovery lists but that thread/start refuses to turn off. */
const UNDISABLEABLE = process.env.FAKE_UNDISABLEABLE;
/** "1": this Codex has no `skills/list`, as an older one. */
const NO_SKILLS_LIST = process.env.FAKE_NO_SKILLS_LIST === "1";
let threadConfig: Record<string, { enabled?: boolean }> = {};

/** Each server of the thread, with "disabled" or "connected". */
function threadServers(): Map<string, string> {
  const status = new Map<string, string>();
  const names = [...CONFIG_SERVERS, ...(ADDED ? [ADDED] : []), ...(HIDDEN ? [HIDDEN] : [])];
  for (const name of names) {
    if (name === "kivobot" && !threadConfig.kivobot) continue;
    status.set(name, threadConfig[name]?.enabled === false ? "disabled" : "connected");
  }
  return status;
}
let turnSeq = 0;
let interrupted: (() => void) | null = null;

const T = (turnId: string) => ({ threadId: THREAD, turnId });
const turnDone = (turnId: string, status: string, error: unknown = null) =>
  out({
    method: "turn/completed",
    params: { threadId: THREAD, turn: { id: turnId, items: [], status, error } },
  });

async function turn(turnId: string, text: string): Promise<void> {
  const word = text.split(/\s+/)[0];
  out({
    method: "turn/started",
    params: { threadId: THREAD, turn: { id: turnId, status: "inProgress" } },
  });
  switch (word) {
    case "hello": {
      const item = { type: "agentMessage", id: "m1", text: "" };
      out({ method: "item/started", params: { ...T(turnId), item } });
      out({
        method: "item/agentMessage/delta",
        params: { ...T(turnId), itemId: "m1", delta: "Hi" },
      });
      out({ method: "item/completed", params: { ...T(turnId), item: { ...item, text: "Hi" } } });
      const last = { inputTokens: 10, outputTokens: 2, totalTokens: 12, cachedInputTokens: 0 };
      out({
        method: "thread/tokenUsage/updated",
        params: { ...T(turnId), tokenUsage: { total: last, last } },
      });
      turnDone(turnId, "completed");
      return;
    }
    case "approve": {
      const item = {
        type: "commandExecution",
        id: "c1",
        command: "/bin/zsh -lc 'touch x'",
        cwd: "/w",
        commandActions: [{ type: "unknown", command: "touch x" }],
        status: "inProgress",
        aggregatedOutput: null,
        exitCode: null,
      };
      out({ method: "item/started", params: { ...T(turnId), item } });
      const reply = await ask("item/commandExecution/requestApproval", {
        ...T(turnId),
        kind: "command",
        itemId: "c1",
        startedAtMs: 0,
        command: item.command,
        commandActions: item.commandActions,
      });
      out({ method: "serverRequest/resolved", params: { threadId: THREAD, requestId: reply.id } });
      const accepted =
        reply.result?.decision === "accept" || reply.result?.decision === "acceptForSession";
      const status = accepted ? "completed" : "declined";
      out({
        method: "item/completed",
        params: { ...T(turnId), item: { ...item, status, exitCode: accepted ? 0 : null } },
      });
      turnDone(turnId, "completed");
      return;
    }
    case "question": {
      const reply = await ask("item/tool/requestUserInput", {
        ...T(turnId),
        itemId: "q1",
        isBlocking: true,
        autoResolutionMs: null,
        questions: [
          {
            id: "q",
            header: "",
            question: "Pick",
            isOther: false,
            isSecret: false,
            options: [{ label: "A", description: "" }],
          },
        ],
      });
      const picked = reply.result?.answers?.q?.answers?.[0] ?? "none";
      out({
        method: "item/started",
        params: { ...T(turnId), item: { type: "agentMessage", id: "m2", text: "" } },
      });
      out({
        method: "item/completed",
        params: {
          ...T(turnId),
          item: { type: "agentMessage", id: "m2", text: `picked ${picked}` },
        },
      });
      turnDone(turnId, "completed");
      return;
    }
    case "elicit": {
      // The KivoBot tool call is answered without a card; another server's is declined.
      const meta = { codex_approval_kind: "mcp_tool_call", tool_name: "team_list" };
      const form = {
        mode: "form",
        message: "Allow?",
        requestedSchema: { type: "object", properties: {} },
      };
      const ours = await ask("mcpServer/elicitation/request", {
        ...T(turnId),
        serverName: "kivobot",
        _meta: meta,
        ...form,
      });
      const theirs = await ask("mcpServer/elicitation/request", {
        ...T(turnId),
        serverName: "github",
        _meta: meta,
        ...form,
      });
      const text = `${ours.result?.action} ${theirs.result?.action}`;
      out({
        method: "item/completed",
        params: { ...T(turnId), item: { type: "agentMessage", id: "m3", text } },
      });
      turnDone(turnId, "completed");
      return;
    }
    case "strange": {
      // An unknown notification, a server request KivoBot does not know, and a line cut in two.
      out({ method: "made/up", params: { threadId: THREAD } });
      const reply = await ask("item/tool/call", { ...T(turnId), tool: "x", arguments: {} });
      const line = JSON.stringify({
        method: "item/completed",
        params: {
          ...T(turnId),
          item: { type: "agentMessage", id: "m4", text: `error ${reply.error?.code}` },
        },
      });
      process.stdout.write(line.slice(0, 25));
      await Bun.sleep(30);
      process.stdout.write(`${line.slice(25)}\n`);
      turnDone(turnId, "completed");
      return;
    }
    case "crash": {
      out({
        method: "item/started",
        params: {
          ...T(turnId),
          item: {
            type: "commandExecution",
            id: "c2",
            command: "make",
            cwd: "/w",
            commandActions: [],
          },
        },
      });
      await Bun.sleep(20);
      process.stderr.write("fatal: the fake engine crashed\n");
      process.exit(3);
      return;
    }
    case "hang": {
      // Starts a grandchild in the same process group, then waits for turn/interrupt.
      const child = Bun.spawn(["sleep", "60"], {
        stdin: "ignore",
        stdout: "ignore",
        stderr: "ignore",
      });
      record({ grandchild: child.pid });
      out({
        method: "item/started",
        params: {
          ...T(turnId),
          item: {
            type: "commandExecution",
            id: "c3",
            command: "sleep 60",
            cwd: "/w",
            commandActions: [],
          },
        },
      });
      await new Promise<void>((resolve) => {
        interrupted = resolve;
      });
      turnDone(turnId, "interrupted");
      return;
    }
    default:
      turnDone(turnId, "failed", {
        message: `fake does not know ${word}`,
        codexErrorInfo: null,
        additionalDetails: null,
      });
  }
}

function handle(msg: Msg): void {
  record(msg);
  if (msg.method === undefined && msg.id !== undefined) {
    waiting.get(msg.id)?.(msg);
    waiting.delete(msg.id);
    return;
  }
  const reply = (result: unknown): void => out({ id: msg.id, result });
  switch (msg.method) {
    case "initialize":
      reply({
        userAgent: "fake/0.0.0",
        codexHome: "/tmp/fake",
        platformFamily: "unix",
        platformOs: "macos",
      });
      return;
    case "initialized":
      return;
    case "account/read":
      reply({
        account: {
          type: "chatgpt",
          email: "someone@example.com",
          planType: "plus",
          workspaceName: "Home",
        },
        userId: "user-123",
        requiresOpenaiAuth: true,
      });
      return;
    case "model/list":
      reply({
        data: [
          {
            id: "gpt-fake-small",
            model: "gpt-fake-small",
            displayName: "Fake small",
            hidden: false,
            isDefault: false,
            supportedReasoningEfforts: [
              { reasoningEffort: "low", description: "" },
              { reasoningEffort: "high", description: "" },
            ],
            defaultReasoningEffort: "low",
          },
        ],
        nextCursor: null,
      });
      return;
    case "skills/list": {
      // Skills Codex found for the folder: one of the user's, one bundled.
      record({ skillsList: msg.params ?? null });
      if (NO_SKILLS_LIST) {
        out({ id: msg.id, error: { code: -32601, message: "Method not found: skills/list" } });
        return;
      }
      reply({
        data: [
          {
            cwd: msg.params?.cwds?.[0] ?? "",
            skills: [
              { name: "xlsx", path: "/home/fake/.agents/skills/xlsx/SKILL.md", scope: "user" },
              { name: "skill-creator", path: "", scope: "system" },
            ],
            errors: [],
          },
        ],
      });
      return;
    }
    case "mcpServerStatus/list": {
      if (msg.params?.threadId) {
        // A thread's servers and whether each one runs.
        const rows = [...threadServers()].map(([name, status]) => ({
          name,
          pluginId: null,
          runtimeStatus: status,
        }));
        reply({ data: rows, nextCursor: null });
        return;
      }
      // Discovery: what the user's config has. A hidden server is not listed here.
      const rows = [
        { name: "github", pluginId: null },
        { name: "from_plugin", pluginId: "plug@1" },
        { name: "codex_apps", pluginId: null },
      ];
      for (const name of [ADDED, UNDISABLEABLE]) if (name) rows.push({ name, pluginId: null });
      record({ discovery: true });
      reply({ data: rows, nextCursor: null });
      return;
    }
    case "thread/start":
    case "thread/resume": {
      // Like Codex: `{ enabled: false }` for a name that is not a config entry has no transport.
      const servers: Record<string, { enabled?: boolean }> = msg.params?.config?.mcp_servers ?? {};
      const known = new Set([...CONFIG_SERVERS, ...(ADDED ? [ADDED] : [])]);
      const unknown = Object.keys(servers).find((name) => !known.has(name));
      if (unknown) {
        out({
          id: msg.id,
          error: {
            code: -32600,
            message: `failed to load configuration: invalid transport\nin \`mcp_servers.${unknown}\``,
          },
        });
        return;
      }
      threadConfig = servers;
      const id = msg.method === "thread/resume" ? msg.params.threadId : THREAD;
      reply({ thread: { id }, model: msg.params?.model ?? "gpt-fake-small" });
      for (const [name, status] of threadServers()) {
        if (status !== "connected") continue;
        out({
          method: "mcpServer/startupStatus/updated",
          params: { threadId: id, name, status: "ready", error: null },
        });
      }
      return;
    }
    case "turn/start": {
      const turnId = `turn-${++turnSeq}`;
      reply({ turn: { id: turnId, items: [], status: "inProgress", error: null } });
      const text =
        (msg.params?.input ?? []).map((i: { text?: string }) => i.text ?? "").at(-1) ?? "";
      void turn(turnId, text);
      return;
    }
    case "turn/interrupt":
      reply({});
      interrupted?.();
      interrupted = null;
      return;
    default:
      out({ id: msg.id, error: { code: -32601, message: `fake: ${msg.method}` } });
  }
}

let buffer = "";
for await (const chunk of Bun.stdin.stream()) {
  buffer += new TextDecoder().decode(chunk);
  for (let i = buffer.indexOf("\n"); i >= 0; i = buffer.indexOf("\n")) {
    const line = buffer.slice(0, i);
    buffer = buffer.slice(i + 1);
    if (line.trim()) handle(JSON.parse(line));
  }
}
