import type { BillingKind, Connection } from "@kivobot/contracts";
import type { StatusTone } from "@kivobot/ui";
import { t } from "../../copy/en";
import { isReady } from "../../hooks";

// Words for a provider's state. One place, so the Providers pane, the create-bot dialog,
// first run, and the bot header say the same thing.

/**
 * ACP presets built from their documents and not yet tried on a real sign-in (4.4, T40).
 * Only OpenCode has run on this Mac. A custom agent is untested by nature.
 */
export const UNTESTED_PRESETS: readonly string[] = [
  "cursor",
  "grok",
  "gemini",
  "goose",
  "qwen",
  "kimi",
  "copilot",
  "kiro",
  "antigravity",
  "hermes",
  "custom",
];

/** The errors adapters report when a session cannot start. */
export const START_ERROR_CODES = [
  "needs_sign_in",
  "foreign_mcp",
  "protocol_version",
  "start_timeout",
  "engine_exited",
  "engine_error",
] as const;
export type StartErrorCode = (typeof START_ERROR_CODES)[number];

export function isStartErrorCode(code: string | null | undefined): code is StartErrorCode {
  return (START_ERROR_CODES as readonly string[]).includes(code ?? "");
}

export function providerName(c: Pick<Connection, "displayName" | "label">): string {
  return c.displayName?.trim() || c.label;
}

export function isUntested(c: Pick<Connection, "preset">): boolean {
  return c.preset !== null && UNTESTED_PRESETS.includes(c.preset);
}

/** What went wrong when a session could not start, in plain words. Null for other codes. */
export function startErrorText(code: string, provider: string): string | null {
  if (!isStartErrorCode(code)) return null;
  return t(`connections.startError.${code}`, { provider });
}

const EMAIL = /[^\s@<>()[\]{}"',;:]+@[^\s@<>()[\]{}"',;:]+\.[^\s@<>()[\]{}"',;:]+/g;
const BEARER = /\bBearer\s+\S+/gi;
const KEY_PREFIX =
  /\b(?:sk|pk|rk|gh[pousr]|github_pat|glpat|xox[abeprs]|ya29|AKIA|AIza|eyJ)[-_.]?[A-Za-z0-9_\-.+/=]{8,}/g;
const LONG_RUN = /[A-Za-z0-9_\-+/=]{24,}/g;

/**
 * Takes out anything shaped like an email address or a secret before provider text is
 * shown. The daemon should never send one, but the screen must not depend on that.
 */
export function redact(text: string): string {
  return (
    text
      .replace(EMAIL, "")
      .replace(BEARER, "")
      .replace(KEY_PREFIX, "")
      // A long run of letters and digits with no spaces is a token, not a word.
      .replace(LONG_RUN, (run) => (/\d/.test(run) && /[A-Za-z]/.test(run) ? "" : run))
      .replace(/\(\s*\)|\[\s*\]|<\s*>|\{\s*\}/g, "")
      .replace(/\s{2,}/g, " ")
      .replace(/\s+([.,;:])/g, "$1")
      .replace(/^[\s\-·:,;]+|[\s\-·:,;]+$/g, "")
  );
}

/** A connection's error as the user should read it. */
export function connectionErrorText(c: Connection): string | null {
  if (!c.error) return null;
  return startErrorText(c.error, providerName(c)) ?? (redact(c.error) || null);
}

/**
 * One status line for a provider. `short` is for list rows: an error says only that it is
 * not working, and the detail beside it explains.
 */
export function statusLine(c: Connection, options: { short?: boolean } = {}): string {
  switch (c.state) {
    case "checking":
      return t("connections.state.checking");
    case "connected": {
      if (c.billing === "free") return t("connections.state.connectedFree");
      if (c.billing === "local") return t("connections.state.connectedLocal");
      const plan = c.planLabel ? redact(c.planLabel) : "";
      return plan
        ? t("connections.state.connectedPlan", { plan })
        : t("connections.state.connected");
    }
    case "needs_sign_in":
      return t("connections.state.needsSignIn");
    case "not_installed":
      return t("connections.state.notInstalled");
    case "untested_version":
      return t("connections.state.untestedVersion", { version: c.version ?? "?" });
    case "error":
      if (options.short) return t("connections.state.error");
      return connectionErrorText(c) ?? t("connections.state.error");
  }
}

export function statusTone(c: Connection): StatusTone {
  switch (c.state) {
    case "connected":
      return "success";
    case "needs_sign_in":
    case "error":
      return "danger";
    case "untested_version":
      return "warning";
    default:
      return "neutral";
  }
}

/** Why a new bot cannot run on this provider, or null when it can. */
export function notReadyReason(c: Connection): string | null {
  if (isReady(c)) return null;
  if (!c.enabled) return t("connections.reason.off");
  switch (c.state) {
    case "checking":
      return t("connections.reason.checking");
    case "needs_sign_in":
      return t("connections.reason.needsSignIn");
    case "not_installed":
      return t("connections.reason.notInstalled");
    default:
      return connectionErrorText(c) ?? t("connections.reason.error");
  }
}

export function billingText(billing: BillingKind, provider: string): string {
  return t(`connections.billing.${billing}`, { provider });
}

/**
 * The best ready provider for the primary bot (J1): Claude Code, then Codex, then OpenCode
 * with a free model, then anything else that is ready.
 */
export function bestReady(connections: Connection[]): Connection | null {
  const ready = connections.filter(isReady);
  const rank = (c: Connection) =>
    c.kind === "claude" ? 0 : c.kind === "codex" ? 1 : c.preset === "opencode" ? 2 : 3;
  return [...ready].sort((a, b) => rank(a) - rank(b))[0] ?? null;
}

/**
 * For a template that needs a strong model (M2, T52b): Claude Code when it is ready, else
 * Codex, else null so the usual rule picks.
 */
export function strongReady(connections: Connection[]): Connection | null {
  const ready = connections.filter(isReady);
  return ready.find((c) => c.kind === "claude") ?? ready.find((c) => c.kind === "codex") ?? null;
}

/** The providers of this build in their steady order (T40 added eight after Grok Build). */
const ORDER = [
  "claude",
  "codex",
  "opencode",
  "cursor",
  "grok",
  "gemini",
  "goose",
  "qwen",
  "kimi",
  "copilot",
  "kiro",
  "antigravity",
  "hermes",
];

/** Providers in a steady order: the ones of this build first, then the rest by name. */
export function providerOrder(a: Connection, b: Connection): number {
  const rank = (c: Connection) => {
    const i = ORDER.indexOf(c.kind === "acp" ? (c.preset ?? "") : c.kind);
    return i === -1 ? ORDER.length : i;
  };
  return rank(a) - rank(b) || a.label.localeCompare(b.label);
}

/** OpenCode's default free model (master plan 17, 2026-11-23). */
export const DEFAULT_FREE_MODEL = "opencode/deepseek-v4.1-flash-free";
