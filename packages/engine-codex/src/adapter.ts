// The Codex engine adapter: probe, models, sign-in command, and sessions.

import { accessSync, constants } from "node:fs";
import { tmpdir } from "node:os";
import type { Connection, EngineCapabilities, ModelInfo } from "@kivobot/contracts";
import type { EngineAdapter, ProbeResult, ProbeTarget, SessionContext } from "@kivobot/engine-kit";
import { stripKeyVars } from "@kivobot/engine-kit/process";
import { type Observer, withAppServer } from "./app-server";
import type { GetAccountResponse } from "./generated/v2/GetAccountResponse";
import type { ModelListParams } from "./generated/v2/ModelListParams";
import type { ModelListResponse } from "./generated/v2/ModelListResponse";
import { ServerNameCache } from "./server-cache";
import { CodexSession, type CodexWarn } from "./session";

export const CODEX_LABEL = "Codex";

export const CODEX_CAPABILITIES: EngineCapabilities = {
  resume: true,
  approvals: true,
  questions: true,
  interrupt: true,
  modelList: "dynamic",
  effort: true,
  mcp: "http",
  images: true,
  usage: true,
  sandbox: true,
};

export interface CodexAdapterOptions {
  /**
   * The program and any arguments before `app-server`. By default the codex binary found on
   * the session's PATH. Tests point it at a fake app-server.
   */
  command?: string[];
  /** Sees every JSON-RPC message of every session, for transcripts. */
  observe?: Observer;
  requestTimeoutMs?: number;
  /** Where the names of the user's MCP servers are kept. Tests pass one with a fake clock. */
  serverNames?: ServerNameCache;
  /** Where a session's warnings go. Left out: one line on the daemon's stderr. */
  warn?: CodexWarn;
}

export function createCodexAdapter(options: CodexAdapterOptions = {}): EngineAdapter {
  const serverNames = options.serverNames ?? new ServerNameCache();
  return {
    kind: "codex",
    probe: (target) => probe(target, options),
    listModels: (connection) => listModels(connection, options),
    signInCommand: (connection) => ({ argv: [connectionBinary(connection), "login"] }),
    async openSession(ctx: SessionContext) {
      const binary = ctx.binaryPath ?? Bun.which("codex", { PATH: ctx.env.PATH ?? "" }) ?? "codex";
      return CodexSession.open(ctx, {
        command: options.command ?? [binary],
        observe: options.observe,
        requestTimeoutMs: options.requestTimeoutMs,
        serverNames,
        ...(options.warn ? { warn: options.warn } : {}),
      });
    },
  };
}

export const codexAdapter: EngineAdapter = createCodexAdapter();

// ---- Probe ----

async function probe(target: ProbeTarget, options: CodexAdapterOptions): Promise<ProbeResult> {
  const base: ProbeResult = {
    label: CODEX_LABEL,
    binaryPath: null,
    version: null,
    state: "not_installed",
    signInMethod: null,
    planLabel: null,
    billing: "unknown",
    capabilities: CODEX_CAPABILITIES,
    error: null,
  };
  const binary = findBinary(target);
  if (!binary) return base;
  const found = { ...base, binaryPath: binary };
  try {
    const version = await withTimeout(readVersion(binary, target.env), target.timeoutMs);
    const command = options.command ?? [binary];
    const account = await withTimeout(
      withAppServer({ command, cwd: tmpdir(), env: target.env, observe: options.observe }, (rpc) =>
        rpc.request<GetAccountResponse>("account/read", {}, target.timeoutMs),
      ),
      target.timeoutMs,
    );
    return { ...found, version, ...accountFields(account) };
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    return { ...found, state: "error", error: `Could not check Codex: ${message.slice(0, 200)}` };
  }
}

function findBinary(target: ProbeTarget): string | null {
  if (target.binaryPathOverride) {
    try {
      accessSync(target.binaryPathOverride, constants.X_OK);
      return target.binaryPathOverride;
    } catch {
      return null;
    }
  }
  return Bun.which("codex", { PATH: target.path });
}

async function readVersion(binary: string, env: Record<string, string>): Promise<string | null> {
  const proc = Bun.spawn([binary, "--version"], {
    env: stripKeyVars(env),
    stdin: "ignore",
    stdout: "pipe",
    stderr: "ignore",
  });
  const [out, code] = await Promise.all([new Response(proc.stdout).text(), proc.exited]);
  if (code !== 0) return null;
  return parseVersion(out);
}

/** "codex-cli 0.170.0" → "0.170.0". */
export function parseVersion(text: string): string | null {
  return /(\d+\.\d+\.\d+(?:[-+][\w.]+)?)/.exec(text)?.[1] ?? null;
}

/**
 * Keeps only whether the user is signed in, how, and the plan name. The email, the user id,
 * and the workspace name are dropped (master plan 7.2).
 */
export function accountFields(
  res: GetAccountResponse,
): Pick<ProbeResult, "state" | "signInMethod" | "planLabel" | "billing"> {
  const account = res.account;
  if (!account) {
    return res.requiresOpenaiAuth
      ? { state: "needs_sign_in", signInMethod: null, planLabel: null, billing: "unknown" }
      : { state: "connected", signInMethod: null, planLabel: null, billing: "unknown" };
  }
  switch (account.type) {
    case "chatgpt":
      return {
        state: "connected",
        signInMethod: "ChatGPT plan",
        planLabel: planName(account.planType),
        billing: "plan",
      };
    case "apiKey":
      return { state: "connected", signInMethod: "API key", planLabel: null, billing: "api_key" };
    case "amazonBedrock":
      return {
        state: "connected",
        signInMethod: "Amazon Bedrock",
        planLabel: null,
        billing: "api_key",
      };
    case "gcp":
      return {
        state: "connected",
        signInMethod: "Google Cloud",
        planLabel: null,
        billing: "api_key",
      };
    default:
      return { state: "connected", signInMethod: null, planLabel: null, billing: "unknown" };
  }
}

function planName(plan: string | null | undefined): string | null {
  if (!plan || plan === "unknown") return null;
  return plan
    .split(/[_\s-]+/)
    .map((word) => word.charAt(0).toUpperCase() + word.slice(1))
    .join(" ");
}

// ---- Models ----

async function listModels(
  connection: Connection,
  options: CodexAdapterOptions,
): Promise<ModelInfo[]> {
  const command = options.command ?? [connectionBinary(connection)];
  const env = stripKeyVars(process.env);
  const models = await withAppServer(
    { command, cwd: tmpdir(), env, observe: options.observe },
    async (rpc) => {
      const rows: ModelListResponse["data"] = [];
      let cursor: string | null = null;
      for (let page = 0; page < 20; page++) {
        const params: ModelListParams = { cursor, includeHidden: false };
        const res: ModelListResponse = await rpc.request("model/list", params);
        rows.push(...res.data);
        cursor = res.nextCursor;
        if (!cursor) break;
      }
      return rows;
    },
  );
  return models.map((m) => toModelInfo(m, connection.billing));
}

export function toModelInfo(
  m: ModelListResponse["data"][number],
  billing: Connection["billing"],
): ModelInfo {
  return {
    id: m.id,
    label: m.displayName || m.id,
    efforts: m.supportedReasoningEfforts.map((e) => e.reasoningEffort),
    defaultEffort: m.defaultReasoningEffort ?? null,
    isDefault: m.isDefault,
    tags: billing === "plan" ? ["plan"] : billing === "api_key" ? ["paid"] : [],
    note: null,
    favorite: false,
    hidden: m.hidden,
  };
}

function connectionBinary(connection: Connection): string {
  return connection.binaryPathOverride ?? connection.binaryPath ?? "codex";
}

async function withTimeout<T>(promise: Promise<T>, ms: number): Promise<T> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  const timeout = new Promise<never>((_, reject) => {
    timer = setTimeout(() => reject(new Error(`no answer after ${ms} ms`)), ms);
  });
  try {
    return await Promise.race([promise, timeout]);
  } finally {
    clearTimeout(timer);
  }
}
