import type {
  AllowScope,
  Answerer,
  ApprovalDecision,
  ApprovalOrigin,
  PermissionRule,
  Question,
  QuestionAnswers,
  QuestionPrompt,
  RuleEffect,
  ToolKind,
} from "@kivobot/contracts";
import { CoreError, notFound } from "../errors";
import type { Emit } from "../events";
import { newId } from "../ids";
import { decideByRules, prefixFor } from "../permissions";
import {
  type ApprovalRecord,
  type Clock,
  type CoreStore,
  type Logger,
  type PermissionRuleRecord,
  type QuestionRecord,
  type TimerId,
  toApproval,
  toQuestion,
} from "../ports";
import { type ItemOwner, makeItem } from "../runs/items";

// The approval broker (master plan 4.6): permission rules, Always allow, the card records,
// expiry, and the question flow. It keeps the cards that are open in memory. The run
// lifecycle in `../runs` decides what a card means for its run.

export type CardKind = "approval" | "question";

/** How a card ended, as the code that waits on it hears it. */
export type CardOutcome =
  | { status: "allowed"; decision: "allow_once" | "allow_always"; message?: string }
  | { status: "denied"; message?: string }
  | { status: "answered"; answers: QuestionAnswers; answeredBy: Answerer }
  | { status: "expired" }
  | { status: "cancelled" };

/** A card that is open: pending, or a helper's question that its bot has first (`with_bot`). */
export interface OpenCard {
  id: string;
  kind: CardKind;
  botId: string;
  runId: string;
  /** `engine`: the engine waits on it. `tool`: one of KivoBot's tools raised it (4.7). */
  source: "engine" | "tool";
  /** The engine's id for the request. null for a tool's card. */
  requestId: string | null;
  status: "pending" | "with_bot";
  /**
   * A run is waiting on this card. A tool's card stops being held when the tool returns
   * without the answer (the waiting rule in 4.7) or its run ends. An engine's card is
   * always held.
   */
  held: boolean;
  fromHelper: boolean;
  /** M2, T41. The group chat the card shows in, or null for the bot's own chat. */
  groupId: string | null;
  title: string;
  /** Time in ms, or null for no limit. */
  expiresAt: number | null;
  /** Called once when the card ends. For an engine card it does nothing. */
  settle(outcome: CardOutcome): void;
}

interface OpenEntry extends OpenCard {
  timer: TimerId | null;
}

interface CardBase {
  botId: string;
  runId: string;
  sessionId: string | null;
  fromHelper: boolean;
  helperLabel: string | null;
  /** M2, T41. The group chat the run works in. */
  groupId?: string | null;
  source: "engine" | "tool";
  requestId: string | null;
  held: boolean;
  expiresAt: number | null;
  /** The `createdAt` of the card's chat item. */
  itemAt: number;
  settle?: (outcome: CardOutcome) => void;
}

export interface ApprovalSpec extends CardBase {
  /** M2, T46. Who asked: the engine, or one of KivoBot's own tools. */
  origin: ApprovalOrigin;
  toolKind: ToolKind;
  title: string;
  detail: string;
  warning: string | null;
  canAlwaysAllow: boolean;
  callId: string | null;
}

export interface QuestionSpec extends CardBase {
  questions: QuestionPrompt[];
  /**
   * Offers a helper's question to its bot before it is stored (master plan 4.20). True means
   * the bot has it first, and the question is stored as `with_bot`.
   */
  offer?: (question: Question) => boolean;
}

export interface BrokerDeps {
  store: CoreStore;
  clock: Clock;
  log: Logger;
}

const iso = (ms: number) => new Date(ms).toISOString();

export class ApprovalBroker {
  private readonly open = new Map<string, OpenEntry>();
  /** Called when a card's time is up. The run lifecycle sets it. */
  onExpire: ((card: OpenCard) => void) | null = null;

  constructor(private readonly deps: BrokerDeps) {}

  // ---- rules ----

  /** The rules that apply to the bot now: its own, and Always allow rules of this chat. */
  rules(botId: string): PermissionRuleRecord[] {
    const current = this.deps.store.sessions.current(botId, "bot");
    return this.deps.store.permissionRules
      .list(botId)
      .filter((r) => r.scope === "bot" || (current !== null && r.sessionId === current.id));
  }

  /** What the bot's rules say about a request, or null when the user must be asked. */
  match(botId: string, toolKind: ToolKind, detail: string): RuleEffect | null {
    return decideByRules(this.rules(botId), toolKind, detail);
  }

  listRules(botId: string): PermissionRule[] {
    if (!this.deps.store.bots.get(botId)) throw notFound("That bot");
    return this.rules(botId).map(({ scope: _s, sessionId: _i, ...rule }): PermissionRule => rule);
  }

  /** `rules.delete`, with an audit entry. */
  deleteRule(id: string): void {
    const { store, clock } = this.deps;
    const rule = store.permissionRules.get(id);
    if (!rule) throw notFound("That rule");
    store.tx(() => {
      store.permissionRules.delete(id);
      store.auditLog.append({
        at: iso(clock.now()),
        action: "rule.deleted",
        botId: rule.botId,
        detail: { ruleId: id, toolKind: rule.toolKind, effect: rule.effect },
      });
    });
  }

  // ---- open cards ----

  get(id: string): OpenCard | undefined {
    return this.open.get(id);
  }

  cardsOf(botId: string): OpenCard[] {
    return [...this.open.values()].filter((c) => c.botId === botId);
  }

  cardsOfRun(runId: string): OpenCard[] {
    return [...this.open.values()].filter((c) => c.runId === runId);
  }

  /** Stores a pending approval and its chat item. */
  openApproval(emit: Emit, spec: ApprovalSpec): ApprovalRecord {
    const now = this.deps.clock.now();
    const id = newId(now);
    const item = makeItem("approval", this.owner(spec), { approvalId: id }, spec.itemAt);
    const record: ApprovalRecord = {
      id,
      botId: spec.botId,
      runId: spec.runId,
      itemId: item.id,
      toolKind: spec.toolKind,
      title: spec.title,
      detail: spec.detail,
      warning: spec.warning,
      status: "pending",
      canAlwaysAllow: spec.canAlwaysAllow,
      expiresAt: spec.expiresAt === null ? null : iso(spec.expiresAt),
      decidedAt: null,
      helperLabel: spec.helperLabel,
      requestId: spec.requestId ?? `tool:${id}`,
      callId: spec.callId,
      decision: null,
      createdAt: iso(now),
      ...(spec.groupId ? { groupId: spec.groupId } : {}),
      origin: spec.origin,
    };
    this.deps.store.approvals.insert(record);
    this.deps.store.items.insert(item);
    emit({ type: "approval.updated", approval: toApproval(record) });
    emit({ type: "item.added", item });
    this.register(id, "approval", spec, spec.title, "pending");
    return record;
  }

  /** Stores a question, pending or with its bot, and its chat item. */
  openQuestion(emit: Emit, spec: QuestionSpec): QuestionRecord {
    const now = this.deps.clock.now();
    const id = newId(now);
    const item = makeItem("question", this.owner(spec), { questionId: id }, spec.itemAt);
    const record: QuestionRecord = {
      id,
      botId: spec.botId,
      runId: spec.runId,
      itemId: item.id,
      questions: spec.questions,
      status: "pending",
      answers: null,
      helperLabel: spec.helperLabel,
      answeredBy: null,
      requestId: spec.requestId ?? `tool:${id}`,
      createdAt: iso(now),
      answeredAt: null,
      ...(spec.groupId ? { groupId: spec.groupId } : {}),
    };
    if (spec.offer) {
      try {
        if (spec.offer(toQuestion({ ...record, status: "with_bot" }))) record.status = "with_bot";
      } catch (error) {
        this.deps.log.warn("question.offer_failed", {
          message: error instanceof Error ? error.message : String(error),
        });
      }
    }
    const status = record.status as OpenCard["status"];
    this.deps.store.questions.insert(record);
    this.deps.store.items.insert(item);
    emit({ type: "question.updated", question: toQuestion(record) });
    emit({ type: "item.added", item });
    this.register(id, "question", spec, spec.questions[0]?.text ?? "", status);
    return record;
  }

  private owner(spec: CardBase): ItemOwner {
    return {
      botId: spec.botId,
      runId: spec.runId,
      sessionId: spec.sessionId,
      fromHelper: spec.fromHelper,
      groupId: spec.groupId ?? null,
    };
  }

  private register(
    id: string,
    kind: CardKind,
    spec: CardBase,
    title: string,
    status: OpenCard["status"],
  ): void {
    const entry: OpenEntry = {
      id,
      kind,
      botId: spec.botId,
      runId: spec.runId,
      source: spec.source,
      requestId: spec.requestId,
      status,
      held: spec.held,
      fromHelper: spec.fromHelper,
      groupId: spec.groupId ?? null,
      title,
      expiresAt: spec.expiresAt,
      settle: spec.settle ?? (() => {}),
      timer: null,
    };
    if (spec.expiresAt !== null) {
      const ms = Math.max(0, spec.expiresAt - this.deps.clock.now());
      entry.timer = this.deps.clock.setTimeout(() => {
        entry.timer = null;
        if (this.open.get(id) === entry) this.onExpire?.(entry);
      }, ms);
    }
    this.open.set(id, entry);
  }

  /** The run stopped waiting on a tool's card. The card stays open (the waiting rule in 4.7). */
  detach(id: string): void {
    const entry = this.open.get(id);
    if (entry && entry.source === "tool") entry.held = false;
  }

  /** A helper's question that its bot had first goes to the user (master plan 4.20). */
  release(emit: Emit, id: string): QuestionRecord {
    const entry = this.open.get(id);
    const record = this.deps.store.questions.get(id);
    if (!record) throw notFound("That question");
    if (!entry || record.status !== "with_bot") {
      throw new CoreError("conflict", "This question is not waiting for its bot.");
    }
    const updated: QuestionRecord = { ...record, status: "pending" };
    this.deps.store.questions.update(updated);
    emit({ type: "question.updated", question: toQuestion(updated) });
    entry.status = "pending";
    return updated;
  }

  // ---- answers ----

  /** Stores the user's decision. Always allow saves a rule. Returns the record and its card. */
  decide(
    emit: Emit,
    id: string,
    decision: ApprovalDecision,
    options: { scope?: AllowScope; message?: string } = {},
  ): { record: ApprovalRecord; card: OpenCard; outcome: CardOutcome } {
    const { store, clock } = this.deps;
    const record = store.approvals.get(id);
    if (!record) throw notFound("That card");
    if (record.status !== "pending")
      throw new CoreError("conflict", "This card was already answered.");
    const card = this.open.get(id);
    if (!card) throw new CoreError("conflict", "The run that asked for this has ended.");
    const now = clock.now();
    const updated: ApprovalRecord = {
      ...record,
      status: decision === "deny" ? "denied" : "allowed",
      decision,
      decidedAt: iso(now),
    };
    store.approvals.update(updated);
    emit({ type: "approval.updated", approval: toApproval(updated) });
    store.auditLog.append({
      at: iso(now),
      action: "approval.decided",
      botId: record.botId,
      detail: { approvalId: id, runId: record.runId, decision, toolKind: record.toolKind },
    });
    if (decision === "allow_always" && record.canAlwaysAllow) {
      this.saveRule(record, options.scope ?? "bot", now);
    }
    this.forget(id);
    const message = options.message === undefined ? {} : { message: options.message };
    const outcome: CardOutcome =
      decision === "deny"
        ? { status: "denied", ...message }
        : { status: "allowed", decision, ...message };
    return { record: updated, card, outcome };
  }

  private saveRule(record: ApprovalRecord, scope: AllowScope, now: number): void {
    const { store } = this.deps;
    const prefix = prefixFor(record.toolKind, record.detail);
    if (prefix === null) return;
    const session = scope === "chat" ? store.sessions.current(record.botId, "bot") : null;
    if (scope === "chat" && !session) return;
    const existing = store.permissionRules
      .list(record.botId)
      .find(
        (r) =>
          r.effect === "allow" &&
          r.toolKind === record.toolKind &&
          r.prefix === prefix &&
          r.scope === scope &&
          r.sessionId === (session?.id ?? null),
      );
    if (existing) return;
    const rule: PermissionRuleRecord = {
      id: newId(now),
      botId: record.botId,
      effect: "allow",
      toolKind: record.toolKind,
      prefix,
      createdAt: iso(now),
      scope,
      sessionId: session?.id ?? null,
    };
    store.permissionRules.insert(rule);
    store.auditLog.append({
      at: iso(now),
      action: "rule.created",
      botId: record.botId,
      detail: { ruleId: rule.id, toolKind: rule.toolKind, scope, approvalId: record.id },
    });
  }

  /** Stores the answers. The first answer wins: a second one is refused. */
  answer(
    emit: Emit,
    id: string,
    answers: QuestionAnswers,
    by: Answerer,
  ): { record: QuestionRecord; card: OpenCard; outcome: CardOutcome } {
    const { store, clock } = this.deps;
    const record = store.questions.get(id);
    if (!record) throw notFound("That question");
    if (record.status !== "pending" && record.status !== "with_bot") {
      throw new CoreError("conflict", "This question was already answered.");
    }
    const known = new Set(record.questions.map((q) => q.id));
    const unknown = Object.keys(answers).find((key) => !known.has(key));
    if (unknown !== undefined) {
      throw new CoreError("invalid", `There is no question "${unknown}" on this card.`);
    }
    const card = this.open.get(id);
    if (!card) throw new CoreError("conflict", "The run that asked this has ended.");
    const now = clock.now();
    const updated: QuestionRecord = {
      ...record,
      status: "answered",
      answers,
      answeredBy: by,
      answeredAt: iso(now),
    };
    store.questions.update(updated);
    emit({ type: "question.updated", question: toQuestion(updated) });
    this.forget(id);
    return { record: updated, card, outcome: { status: "answered", answers, answeredBy: by } };
  }

  /** Ends an open card as cancelled or expired. Returns it, or null when it was not open. */
  close(emit: Emit, id: string, status: "cancelled" | "expired"): OpenCard | null {
    const { store, clock } = this.deps;
    const card = this.open.get(id) ?? null;
    const now = clock.now();
    const approval = store.approvals.get(id);
    if (approval?.status === "pending") {
      const ended: ApprovalRecord = { ...approval, status, decidedAt: iso(now) };
      store.approvals.update(ended);
      emit({ type: "approval.updated", approval: toApproval(ended) });
      if (status === "expired") {
        store.auditLog.append({
          at: iso(now),
          action: "approval.expired",
          botId: approval.botId,
          detail: { approvalId: id, runId: approval.runId, toolKind: approval.toolKind },
        });
      }
    }
    const question = store.questions.get(id);
    if (question && (question.status === "pending" || question.status === "with_bot")) {
      const ended: QuestionRecord = { ...question, status };
      store.questions.update(ended);
      emit({ type: "question.updated", question: toQuestion(ended) });
    }
    this.forget(id);
    return card;
  }

  /** After a restart: every card still open in the store is cancelled (master plan 4.7). */
  cancelStored(emit: Emit): number {
    const { store, clock } = this.deps;
    const now = clock.now();
    let n = 0;
    for (const approval of store.approvals.listByStatus(["pending"])) {
      const cancelled: ApprovalRecord = { ...approval, status: "cancelled", decidedAt: iso(now) };
      store.approvals.update(cancelled);
      emit({ type: "approval.updated", approval: toApproval(cancelled) });
      n++;
    }
    for (const question of store.questions.listByStatus(["pending", "with_bot"])) {
      const cancelled: QuestionRecord = { ...question, status: "cancelled" };
      store.questions.update(cancelled);
      emit({ type: "question.updated", question: toQuestion(cancelled) });
      n++;
    }
    return n;
  }

  /**
   * For a bot that is being deleted: each of its open cards ends as cancelled. Returns them,
   * so the caller settles each one and nothing waits on a card that is gone.
   */
  cancelBot(emit: Emit, botId: string): OpenCard[] {
    const closed: OpenCard[] = [];
    for (const card of this.cardsOf(botId)) {
      const ended = this.close(emit, card.id, "cancelled");
      if (ended) closed.push(ended);
    }
    return closed;
  }

  shutdown(): void {
    for (const id of [...this.open.keys()]) this.forget(id);
  }

  private forget(id: string): void {
    const entry = this.open.get(id);
    if (!entry) return;
    if (entry.timer !== null) this.deps.clock.clearTimeout(entry.timer);
    entry.timer = null;
    this.open.delete(id);
  }
}
