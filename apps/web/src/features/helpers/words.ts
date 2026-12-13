import type {
  Connection,
  HelperItem,
  HelperRole,
  Item,
  ModelInfo,
  Run,
  RunStatus,
  RunUsage,
} from "@kivobot/contracts";
import type { StatusTone } from "@kivobot/ui";
import { t } from "../../copy/en";

// Pure words and rules for the helpers screens. No React, so the tests read them directly.

const ENDED: readonly RunStatus[] = ["completed", "failed", "cancelled", "interrupted", "expired"];

export function isEnded(status: RunStatus): boolean {
  return ENDED.includes(status);
}

/** A helper that can still be stopped. */
export function isActive(status: RunStatus): boolean {
  return !isEnded(status);
}

export function roleWord(role: HelperRole): string {
  return t(`helpers.role.${role}`);
}

export function stateWord(status: RunStatus): string {
  return t(`helpers.state.${status}`);
}

/** The state mark's tone. The words always sit beside it, so it is never colour alone. */
export function stateTone(status: RunStatus): StatusTone {
  switch (status) {
    case "completed":
      return "success";
    case "waiting_approval":
    case "waiting_user":
      return "warning";
    case "failed":
    case "expired":
    case "interrupted":
      return "danger";
    default:
      return "neutral";
  }
}

/** "12 s", "3 min 4 s", "1 h 5 min". */
export function elapsedText(ms: number): string {
  const total = Math.max(0, Math.floor(ms / 1000));
  const h = Math.floor(total / 3600);
  const m = Math.floor((total % 3600) / 60);
  const s = total % 60;
  if (h > 0) return t("helpers.time.hours", { h, m });
  if (m > 0) return t("helpers.time.minutes", { m, s });
  return t("helpers.time.seconds", { s });
}

/** How long the helper has worked: from its start to its end, or to now while it works. */
export function elapsedMs(
  item: Pick<HelperItem, "createdAt" | "updatedAt" | "status">,
  run: Pick<Run, "startedAt" | "endedAt" | "queuedAt"> | null,
  now: number,
): number {
  const start = Date.parse(run?.startedAt ?? run?.queuedAt ?? item.createdAt);
  const endIso = run?.endedAt ?? (isEnded(item.status) ? item.updatedAt : null);
  const end = endIso ? Date.parse(endIso) : now;
  return Number.isFinite(start) && Number.isFinite(end) ? end - start : 0;
}

export function compactNumber(n: number): string {
  if (n < 1000) return String(Math.round(n));
  if (n < 1_000_000) return `${(n / 1000).toFixed(n < 10_000 ? 1 : 0)}k`;
  return `${(n / 1_000_000).toFixed(1)}M`;
}

/** "1.2k in, 300 out, $0.0123 spent", or null when the provider reported nothing. */
export function usageText(usage: RunUsage | null | undefined): string | null {
  if (!usage) return null;
  const parts: string[] = [];
  const input = usage.inputTokens;
  const output = usage.outputTokens;
  if (input !== undefined && output !== undefined) {
    parts.push(
      t("helpers.usage.tokens", { input: compactNumber(input), output: compactNumber(output) }),
    );
  } else if (input !== undefined) {
    parts.push(t("helpers.usage.input", { input: compactNumber(input) }));
  } else if (output !== undefined) {
    parts.push(t("helpers.usage.output", { output: compactNumber(output) }));
  }
  if (usage.costUsd !== undefined) {
    const amount = `$${usage.costUsd.toFixed(usage.costUsd < 1 ? 4 : 2)}`;
    parts.push(t("helpers.usage.cost", { amount }));
  }
  return parts.length > 0 ? parts.join(", ") : null;
}

export function addUsage(a: RunUsage | null, b: RunUsage | null): RunUsage | null {
  if (!a) return b;
  if (!b) return a;
  const sum = (x?: number, y?: number) =>
    x === undefined && y === undefined ? undefined : (x ?? 0) + (y ?? 0);
  const out: RunUsage = {};
  const input = sum(a.inputTokens, b.inputTokens);
  const output = sum(a.outputTokens, b.outputTokens);
  const cost = sum(a.costUsd, b.costUsd);
  if (input !== undefined) out.inputTokens = input;
  if (output !== undefined) out.outputTokens = output;
  if (cost !== undefined) out.costUsd = cost;
  return out;
}

/** Why a helper did not finish, in one line. */
export function endReason(status: RunStatus, run: Pick<Run, "error"> | null): string | null {
  const message = run?.error?.message?.trim();
  switch (status) {
    case "failed":
      return message || t("helpers.reason.failed");
    case "cancelled":
      return message || t("helpers.reason.cancelled");
    case "interrupted":
      return message || t("helpers.reason.interrupted");
    case "expired":
      return message || t("helpers.reason.expired");
    default:
      return null;
  }
}

/** The connection's name as the chat shows it: its display name, else its label. */
export function providerName(c: Pick<Connection, "displayName" | "label">): string {
  return c.displayName ?? c.label;
}

/**
 * The connection a helper item runs on. The run names it; before the run is known, the
 * provider's name on the item finds it.
 */
export function connectionFor(
  item: Pick<HelperItem, "providerLabel">,
  run: Pick<Run, "helper"> | null,
  connections: readonly Connection[],
): Connection | null {
  const id = run?.helper?.connectionId;
  if (id) {
    const byId = connections.find((c) => c.id === id);
    if (byId) return byId;
  }
  return connections.find((c) => providerName(c) === item.providerLabel) ?? null;
}

/** The model's name and tags, from the provider's model list when it has the model. */
export function modelView(
  modelId: string | null,
  models: readonly ModelInfo[],
): { label: string; tags: ModelInfo["tags"] } {
  // No model named: the provider picks. Today's default may not be what ran, so say so.
  const info = modelId === null ? undefined : models.find((m) => m.id === modelId);
  // The alias `default` with no list entry to name it reads the same as no model.
  const fallback = isDefaultAlias(modelId) ? null : modelId;
  return {
    label: info?.label ?? fallback ?? t("helpers.model.providerDefault"),
    tags: info?.tags ?? [],
  };
}

/** "Mock B · Mock B Quick". */
export function helperName(provider: string, model: string): string {
  return t("helpers.model.label", { provider, model });
}

/** Items in chat order: by time, then by id. */
export function sortItems(items: Iterable<Item>): Item[] {
  return [...items].sort(
    (a, b) => a.createdAt.localeCompare(b.createdAt) || a.id.localeCompare(b.id),
  );
}

/** The helper's result: its last message. */
export function resultOf(items: readonly Item[]): Item | null {
  for (let i = items.length - 1; i >= 0; i--) {
    const item = items[i];
    if (item?.kind === "bot_message") return item;
  }
  return null;
}

/** The first lines of an answer, as plain text, for the verdict's quote. */
export function quoteOf(text: string, max = 120): string {
  const plain = text
    .replace(/```[\s\S]*?```/g, " ")
    .replace(/[`*_#>]+/g, "")
    .replace(/\[([^\]]*)\]\([^)]*\)/g, "$1")
    .replace(/\s+/g, " ")
    .trim();
  return plain.length > max ? `${plain.slice(0, max - 1).trimEnd()}…` : plain;
}

/**
 * The message "Send findings to the bot" sends: a fixed first line, a short quote of the
 * answer it checked (when the chat still has it), then the verdict.
 */
export function findingsMessage(
  model: string,
  verdict: string,
  limit: number,
  answerQuote: string | null = null,
): string {
  const first = t("helpers.verdict.messageHeader", { model });
  const quoted = answerQuote
    ? `${first}\n${t("helpers.verdict.messageAbout", { quote: answerQuote })}`
    : first;
  // The quote goes when it would leave no room for the verdict.
  const header = quoted.length + 2 < limit / 2 ? quoted : first;
  const body = verdict.trim();
  const room = limit - header.length - 2;
  return `${header}\n\n${body.length > room ? `${body.slice(0, Math.max(0, room - 1))}…` : body}`;
}

// ---- second opinion ----

export interface OpinionModel {
  connectionId: string;
  model: ModelInfo;
  /** The bot runs on this model. */
  yours: boolean;
}

export interface OpinionProvider {
  connection: Connection;
  /** Favourites and the default, or every match while searching. */
  models: OpinionModel[];
  /** Models left out of the short list. */
  more: number;
  loading: boolean;
  error: string | null;
}

/**
 * The second-opinion list: each provider a helper of this bot may use, with its favourite
 * and default models, or every model that matches the search. Hidden models are left out.
 */
export function opinionProviders(input: {
  connections: readonly Connection[];
  allowed: readonly string[] | null;
  models: Record<string, { models: ModelInfo[]; loading: boolean; error: string | null }>;
  bot: { connectionId: string; model: string | null };
  query: string;
}): OpinionProvider[] {
  const q = input.query.trim().toLowerCase();
  const out: OpinionProvider[] = [];
  for (const connection of input.connections) {
    if (input.allowed !== null && !input.allowed.includes(connection.id)) continue;
    const entry = input.models[connection.id] ?? { models: [], loading: true, error: null };
    const visible = entry.models.filter((m) => !m.hidden);
    const ownProvider = connection.id === input.bot.connectionId;
    const ownModel =
      input.bot.model ?? (ownProvider ? (visible.find((m) => m.isDefault)?.id ?? null) : null);
    const yours = (m: ModelInfo) => ownProvider && m.id === ownModel;
    const short = q
      ? visible.filter(
          (m) =>
            m.label.toLowerCase().includes(q) ||
            m.id.toLowerCase().includes(q) ||
            providerName(connection).toLowerCase().includes(q),
        )
      : visible.filter((m) => m.favorite || m.isDefault || yours(m));
    if (q && short.length === 0) continue;
    const models = [...short].sort(
      (a, b) =>
        Number(yours(b)) - Number(yours(a)) ||
        Number(b.isDefault) - Number(a.isDefault) ||
        Number(b.favorite) - Number(a.favorite) ||
        a.label.localeCompare(b.label),
    );
    out.push({
      connection,
      models: models.map((model) => ({ connectionId: connection.id, model, yours: yours(model) })),
      more: q ? 0 : visible.length - short.length,
      loading: entry.loading && entry.models.length === 0,
      error: entry.error,
    });
  }
  return out.sort(
    (a, b) =>
      Number(b.connection.id === input.bot.connectionId) -
        Number(a.connection.id === input.bot.connectionId) ||
      providerName(a.connection).localeCompare(providerName(b.connection)),
  );
}

/** A message the second opinion can check: the bot's own finished answer from a run. */
export function canCheck(item: Item): boolean {
  return item.kind === "bot_message" && !item.fromHelper && item.runId !== null && !item.streaming;
}

// ---- last job ----

/**
 * The runs of the bot's last job, newest first: its latest run, and the runs before it that
 * a `reply` run answered (master plan 4.20). Runs not loaded yet end the chain.
 */
export function jobChain(latest: Run, byId: Record<string, Run>): Run[] {
  const chain = [latest];
  let current = latest;
  for (let i = 0; i < 16; i++) {
    if (current.trigger !== "reply" || !current.triggerRef) break;
    const before = byId[current.triggerRef];
    if (!before || before.botId !== latest.botId || before.parentRunId !== null) break;
    chain.push(before);
    current = before;
  }
  return chain;
}

export interface JobModelRow {
  key: string;
  connectionId: string;
  model: string | null;
  /** The bot's own runs, not a helper's. */
  own: boolean;
  usage: RunUsage | null;
}

/** No model named, or Claude Code's `default`: the provider's default model. */
function isDefaultAlias(model: string | null): boolean {
  return model === null || model === "default";
}

/**
 * One row per provider and model that worked on the job, with its usage summed. A run that
 * holds no model or the alias `default` (one from before the engine named its real model, or
 * one that ended before it did) joins the row of the real model when the same provider shows
 * exactly one in this job. Otherwise all such runs share one "provider default" row.
 */
export function jobModels(runs: readonly Run[], helperRuns: readonly Run[], botConnection: string) {
  const entries: Array<{
    connectionId: string;
    model: string | null;
    own: boolean;
    usage: RunUsage | null;
  }> = [];
  for (const run of runs) {
    entries.push({ connectionId: botConnection, model: run.model, own: true, usage: run.usage });
  }
  for (const run of helperRuns) {
    if (!run.helper) continue;
    const model = run.helper.model ?? run.model;
    entries.push({ connectionId: run.helper.connectionId, model, own: false, usage: run.usage });
  }
  const group = (e: { own: boolean; connectionId: string }) =>
    `${e.own ? "bot" : "helper"}:${e.connectionId}`;
  const named = new Map<string, Set<string>>();
  for (const e of entries) {
    if (isDefaultAlias(e.model)) continue;
    const set = named.get(group(e)) ?? new Set<string>();
    set.add(e.model as string);
    named.set(group(e), set);
  }
  const rows = new Map<string, JobModelRow>();
  for (const e of entries) {
    let model = e.model;
    if (isDefaultAlias(model)) {
      const real = named.get(group(e));
      model = real?.size === 1 ? ([...real][0] as string) : null;
    }
    const key = `${group(e)}:${model ?? ""}`;
    const row = rows.get(key);
    if (row) row.usage = addUsage(row.usage, e.usage);
    else rows.set(key, { key, connectionId: e.connectionId, model, own: e.own, usage: e.usage });
  }
  return [...rows.values()];
}
