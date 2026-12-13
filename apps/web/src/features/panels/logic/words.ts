import {
  type Approval,
  alwaysAllowReach,
  type Item,
  type PermissionRule,
  type Question,
  type RunStatus,
} from "@kivobot/contracts";
import { RequestError } from "../../../client/socket";
import { t } from "../../../copy/en";

// Plain words for the panel: what a saved rule covers, a run's steps, durations, and errors.

/**
 * What a saved rule covers, in the same words the approval card used when the rule was made.
 * The reach comes from `alwaysAllowReach`, which the core's rule matcher reads too.
 */
export function ruleCoverage(rule: Pick<PermissionRule, "toolKind" | "prefix">): string {
  const detail = (rule.prefix ?? "").trim();
  const reach = alwaysAllowReach(rule.toolKind, detail);
  switch (reach) {
    case null:
      return t("panels.details.ruleAll");
    case "exact":
      return rule.toolKind === "shell"
        ? t("chat.approval.covers.exactCommand", { detail })
        : t("chat.approval.covers.exactPath", { detail });
    case "command_with_arguments":
      return t("chat.approval.covers.command", { detail });
    case "path_and_inside":
      return t("chat.approval.covers.path", { detail });
    case "prefix":
      return t("chat.approval.covers.prefix", { detail });
  }
}

export function toolKindWord(kind: PermissionRule["toolKind"]): string {
  return t(`panels.activity.toolKind.${kind}` as never);
}

/** "850 ms", "12 s", "3 min 4 s", "1 h 5 min". */
export function durationWords(ms: number): string {
  if (ms < 0) return "0 s";
  if (ms < 1000) return `${Math.round(ms)} ms`;
  const s = Math.round(ms / 1000);
  if (s < 60) return `${s} s`;
  const m = Math.floor(s / 60);
  if (m < 60) return s % 60 === 0 ? `${m} min` : `${m} min ${s % 60} s`;
  const h = Math.floor(m / 60);
  return m % 60 === 0 ? `${h} h` : `${h} h ${m % 60} min`;
}

/** A short form of a number of tokens: 950, 12.4k, 1.2M. */
export function compactNumber(n: number): string {
  if (n < 1000) return String(n);
  if (n < 1_000_000) return `${(n / 1000).toFixed(n < 10_000 ? 1 : 0)}k`;
  return `${(n / 1_000_000).toFixed(1)}M`;
}

export function runStatusWord(status: RunStatus | "skipped"): string {
  return t(`panels.activity.status.${status}` as never);
}

/** The reason in an error, for "Could not save. {reason}". */
export function reasonOf(error: unknown): string {
  if (error instanceof RequestError) {
    return error.error.code === "not_implemented" ? t("panels.notBuilt") : error.message;
  }
  return error instanceof Error ? error.message : String(error);
}

/** The words for an error code a hook reports, such as "not_implemented". */
export function codeWords(code: string): string {
  return code === "not_implemented" ? t("panels.notBuilt") : t("panels.errorCode", { code });
}

// ---- run steps ----

export type StepState =
  | "running"
  | "done"
  | "failed"
  | "denied"
  | "waiting"
  | "allowed"
  | "expired"
  | "cancelled"
  | "answered";

export interface RunStep {
  id: string;
  /** The kind in words: "Command", "Reply", "Approval". */
  kind: string;
  /** The tool kind, for its icon. null when the step is not a tool. */
  toolKind: PermissionRule["toolKind"] | null;
  title: string;
  state: StepState;
  /** How long it took, in ms. null while it runs or when nothing is known. */
  durationMs: number | null;
  createdAt: string;
}

const firstLine = (text: string) => text.trim().split("\n")[0]?.slice(0, 140) ?? "";

function span(item: Item): number | null {
  const ms = Date.parse(item.updatedAt) - Date.parse(item.createdAt);
  return Number.isNaN(ms) || ms <= 0 ? null : ms;
}

function approvalState(a: Approval | undefined): StepState {
  switch (a?.status) {
    case "allowed":
      return "allowed";
    case "denied":
      return "denied";
    case "expired":
      return "expired";
    case "cancelled":
      return "cancelled";
    default:
      return "waiting";
  }
}

function questionState(q: Question | undefined): StepState {
  switch (q?.status) {
    case "answered":
      return "answered";
    case "expired":
      return "expired";
    case "cancelled":
      return "cancelled";
    default:
      return "waiting";
  }
}

function runState(status: RunStatus): StepState {
  switch (status) {
    case "completed":
      return "done";
    case "failed":
    case "interrupted":
      return "failed";
    case "cancelled":
      return "cancelled";
    case "expired":
      return "expired";
    case "waiting_approval":
    case "waiting_user":
      return "waiting";
    default:
      return "running";
  }
}

/** The run's items as timeline steps, in chat order. */
export function runSteps(
  items: Item[],
  cards: { approvals: Record<string, Approval>; questions: Record<string, Question> },
): RunStep[] {
  return items.map((item): RunStep => {
    const base = {
      id: item.id,
      kind: t(`panels.activity.kind.${item.kind}` as never),
      toolKind: null,
      createdAt: item.createdAt,
    };
    switch (item.kind) {
      case "user_message":
        return { ...base, title: firstLine(item.text), state: "done", durationMs: null };
      case "bot_message":
      case "reasoning":
        return {
          ...base,
          title: firstLine(item.text),
          state: item.streaming ? "running" : "done",
          durationMs: item.streaming ? null : span(item),
        };
      case "tool_call": {
        const state: StepState =
          item.status === "completed"
            ? "done"
            : item.status === "running"
              ? "running"
              : item.status;
        return {
          ...base,
          kind: toolKindWord(item.toolKind),
          toolKind: item.toolKind,
          title: item.title,
          state,
          durationMs: state === "running" ? null : span(item),
        };
      }
      case "plan": {
        const done = item.steps.filter((s) => s.status === "done").length;
        return {
          ...base,
          title: t("panels.activity.planSteps", { done, total: item.steps.length }),
          state: done === item.steps.length ? "done" : "running",
          durationMs: null,
        };
      }
      case "approval": {
        const a = cards.approvals[item.approvalId];
        return { ...base, title: a?.title ?? "", state: approvalState(a), durationMs: null };
      }
      case "question": {
        const q = cards.questions[item.questionId];
        return {
          ...base,
          title: firstLine(q?.questions[0]?.text ?? ""),
          state: questionState(q),
          durationMs: null,
        };
      }
      case "helper":
        return { ...base, title: item.title, state: runState(item.status), durationMs: null };
      case "limit_reached":
        return {
          ...base,
          title: item.providerLabel,
          state:
            item.status === "pending"
              ? "waiting"
              : item.status === "cancelled"
                ? "cancelled"
                : "done",
          durationMs: null,
        };
      case "workflow_review":
        return {
          ...base,
          title: item.workflowName,
          state:
            item.status === "pending"
              ? "waiting"
              : item.status === "stopped"
                ? "cancelled"
                : "done",
          durationMs: null,
        };
      case "page":
        return { ...base, title: item.title, state: "done", durationMs: null };
      default:
        return { ...base, title: firstLine(item.text), state: "done", durationMs: null };
    }
  });
}

// ---- memory ----

/** The headings a memory file starts with (master plan 4.8). */
export function memoryTemplate(scope: "bot" | "user"): string {
  return scope === "bot" ? t("panels.memory.templateBot") : t("panels.memory.templateUser");
}

/**
 * True when the file on disk changed while the user was editing: it differs from what the
 * edit started from and from what the user is saving right now.
 */
export function changedElsewhere(input: {
  editing: boolean;
  base: string | null;
  current: string | null;
  saving: string | null;
}): boolean {
  if (!input.editing || input.base === null || input.current === null) return false;
  return input.current !== input.base && input.current !== input.saving;
}
