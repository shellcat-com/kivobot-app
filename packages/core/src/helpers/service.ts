import type {
  AppEvent,
  BillingKind,
  Bot,
  Connection,
  HelperItem,
  HelperRole,
  Item,
  ModelInfo,
  QuestionAnswers,
  RunStatus,
  Settings,
} from "@kivobot/contracts";
import { CoreError, notFound } from "../errors";
import type { EventHub } from "../events";
import { newId } from "../ids";
import { resolvePath } from "../permissions";
import type { Clock, CoreStore, Logger, QuestionRecord, RunRecord, TimerId } from "../ports";
import { toApproval, toQuestion, toRun } from "../ports";
import {
  ACTIVE_STATUSES,
  type ContextProvider,
  ENDED_STATUSES,
  type HelperQuestionHandler,
  makeItem,
  makeNote,
  type Orchestrator,
  type RunGate,
} from "../runs";
import { type FollowUp, laterNote, type ToolText, WAIT_LIMIT_MS, Waiter } from "../team";
import {
  answersText,
  type HelperView,
  labelOf,
  noResult,
  questionText,
  refusalText,
  resultBlock,
  titleOf,
} from "./format";
import { HELPERS_PER_JOB, ONCE_REF, PREVIEW_MAX, QUESTION_WAIT_MS, STATUS_IDS_MAX } from "./limits";
import { buildHelperInstructions, buildReviewBrief } from "./prompt";

// Helpers (master plan 4.20): temporary agents a bot starts on any connected provider and
// model, inside one job. Every rule is enforced here, before anything starts or while it
// runs. None of them depends on the bot obeying its prompt.
//
// - A helper is a child run (T07). Core derives its mode: the bot's mode when it may change
//   files, Read only otherwise. Its session gets the helper prompt and the brief, nothing else.
// - The exact-model rule: a named provider and model are used as given, or the call fails.
// - One writer per folder: a gate holds a second helper that changes files in the same folder.
//   Folders are compared by their real path, so a symbolic link is the folder it points at.
// - Waiting goes through `waitOrLater` (4.7). A wait returns the result, a question, or at
//   4 minutes the "comes later" note. Late results arrive together in one `reply` run.
// - A helper's question goes to its bot when a run of the bot waits for that helper, and to
//   the user otherwise, after 2 minutes, or when the bot's run ends.

/** Where the service reads model lists and billing labels. The daemon passes T10's service. */
export interface HelperModelSource {
  /** The whole list, with the user's favourite and hidden flags. Throws when it cannot be read. */
  list(connectionId: string): Promise<ModelInfo[]>;
  /** Favourites and the default, at most eight, or a search of the whole list. */
  shortList(connectionId: string, search?: string): Promise<{ models: ModelInfo[]; more: number }>;
  billing(connection: Connection, model: ModelInfo | null): { kind: BillingKind; text: string };
}

export interface HelperServiceDeps {
  store: CoreStore;
  hub: EventHub;
  clock: Clock;
  orchestrator: Orchestrator;
  log: Logger;
  settings: () => Settings;
  models: HelperModelSource;
}

/** What `helper_run` asks for. */
export interface HelperRequest {
  brief: string;
  title?: string | undefined;
  connectionId?: string | undefined;
  model?: string | undefined;
  effort?: string | undefined;
  role?: HelperRole | undefined;
  mayChangeFiles?: boolean | undefined;
  /** On unless set. */
  wait?: boolean | undefined;
  requestId?: string | undefined;
}

export interface HelperWaitOptions {
  /** How long a wait may hold the call. Default and maximum: 4 minutes. */
  holdMs?: number | undefined;
  /** The engine gave up on the call. */
  signal?: AbortSignal | undefined;
}

export interface HelperCallOptions extends HelperWaitOptions {
  wait?: boolean | undefined;
  /** The caller's active run, which waits. Without one the call cannot wait. */
  runId?: string | null | undefined;
}

/** `helper_answer`: the answers, or a hand-over to the user. */
export type HelperReply = { answers: Record<string, string[] | string> } | { askUser: true };

/** Why a helper did not start. */
export type RefusalCode =
  | "no_run"
  | "helpers_off"
  | "provider_unavailable"
  | "model_unavailable"
  | "effort_unavailable"
  | "mode_escalation"
  | "too_many_helpers"
  | "job_limit"
  | "denied";

/** Why a provider cannot be used. */
export type UnavailableReason =
  | "removed"
  | "switched_off"
  | "not_installed"
  | "not_signed_in"
  | "checking"
  | "error"
  | "not_allowed";

export interface HelperModelView {
  id: string;
  label: string;
  efforts: string[];
  defaultEffort: string | null;
  isDefault: boolean;
  tags: ModelInfo["tags"];
  /** The bot's own model. */
  yours: boolean;
}

export interface HelperProviderView {
  connectionId: string;
  name: string;
  /** The bot's own provider. */
  yours: boolean;
  state: "ready" | "unavailable";
  reason: UnavailableReason | null;
  /** One sentence the bot can pass to the user. */
  why: string | null;
  billing: string;
  models: HelperModelView[];
  /** Models of this provider left out of the short list. Search finds them. */
  moreModels: number;
  /** The provider publishes no model list, so any model id is accepted. */
  anyModel: boolean;
  modelsError: string | null;
}

export interface HelperModelsView {
  helpersAllowed: boolean;
  /** Set when helpers are switched off for this bot: one sentence that says so. */
  helpersOff: string | null;
  you: { connectionId: string; model: string | null };
  limits: { atOnce: number; unfinished: number; perJob: number; usedInJob: number | null };
  providers: HelperProviderView[];
}

interface Refusal {
  code: RefusalCode;
  sentence: string;
  advice?: string;
  /** Add a `helper_unavailable` note to the chat with this connection id as its ref. */
  noteRef?: string;
}

interface Plan {
  connection: Connection;
  provider: string;
  model: string | null;
  modelInfo: ModelInfo | null;
  effort: string | null;
  role: HelperRole;
  mayChangeFiles: boolean;
  title: string;
  brief: string;
  billing: { kind: BillingKind; text: string };
}

type WatchOutcome = { kind: "ended" } | { kind: "question"; helperId: string; questionId: string };

interface Watch {
  /** The bot's run that waits. */
  runId: string;
  helperIds: ReadonlySet<string>;
  /** Still takes a question. */
  open: boolean;
  resolve(outcome: WatchOutcome): void;
}

/** Why a queued helper that changes files waits. Shown on its item as `resultPreview`. */
export const WRITER_WAIT =
  "Waiting for the helper that is changing files in this folder to finish.";

const REQUEST_REF = "request:";
const REVIEW_REF = "review:";
const NO_RUN =
  "No run of yours is active on this session, so a helper cannot start now. Try again in your next turn.";

/**
 * A helper the user started, not the bot: a second opinion, or "Ask once" (T33). Its result
 * is never sent to the bot, its question goes to the user, and it counts toward no job.
 */
const isReview = (run: RunRecord): boolean =>
  (run.triggerRef?.startsWith(REVIEW_REF) || run.triggerRef?.startsWith(ONCE_REF)) ?? false;
const isEnded = (status: RunStatus): boolean => ENDED_STATUSES.includes(status);
const isOpen = (status: RunStatus): boolean =>
  status === "queued" || ACTIVE_STATUSES.includes(status);
const iso = (ms: number): string => new Date(ms).toISOString();
const messageOf = (error: unknown): string =>
  error instanceof Error ? error.message : String(error);

export class HelperService {
  private readonly waiter: Waiter;
  private readonly watches = new Set<Watch>();
  /** Questions a bot has first: the question id to its helper and the 2-minute timer. */
  private readonly taken = new Map<
    string,
    { helperRunId: string; parentRunId: string; timer: TimerId }
  >();
  /**
   * One watcher per bot run that has a question from a helper: the run's id to those
   * questions. When the run ends they go to the user. The entry is removed when its last
   * question settles.
   */
  private readonly askedRuns = new Map<string, Set<string>>();
  /**
   * Reply runs that are queued and have not started, with the helpers whose results they
   * carry. A result is marked delivered when the reply run's turn takes it.
   */
  private readonly claims = new Map<
    string,
    { botId: string; parentRunId: string; ids: string[] }
  >();
  /**
   * Per bot: runs whose reply run ended before its turn started. The bot's next turn carries
   * their results.
   */
  private readonly stranded = new Map<string, Set<string>>();
  /** Cost cards that are open, per bot: their approval ids. They count as unfinished helpers. */
  private readonly spending = new Map<string, Set<string>>();
  /** `requestId`s whose helper waits on a cost card. */
  private readonly spendRequests = new Map<string, string>();
  /** Helper runs whose end is watched, and parent runs whose end is watched. */
  private readonly tracked = new Set<string>();
  private readonly trackedParents = new Set<string>();
  /** Helper run id to the id of its item in the bot's chat. */
  private readonly itemIds = new Map<string, string>();
  /**
   * Helper run id to the label its cards carry: the provider and the model's label from the
   * provider's model list. Only kept while the helper runs, and only when the label is not
   * the model's id. `model` is the id the label is for: once the engine names another model,
   * such as the real one behind `default`, the label no longer applies.
   */
  private readonly cardLabels = new Map<string, { model: string; label: string }>();
  /** Queued helpers that the writer gate holds. */
  private readonly writerHeld = new Set<string>();
  private readonly syncing = new Set<string>();
  private removers: Array<() => void> = [];
  private attached = false;

  constructor(private readonly deps: HelperServiceDeps) {
    this.waiter = new Waiter({ orchestrator: deps.orchestrator, clock: deps.clock, log: deps.log });
  }

  // ---- lifecycle ----

  /**
   * Registers with the run service: the handler for helpers' questions, one turn-context
   * provider (plus the waiter's for reply runs), the writer gate, and a listener that keeps
   * each helper item current.
   */
  attach(): void {
    if (this.attached) return;
    this.attached = true;
    const { orchestrator, hub } = this.deps;
    this.removers = [
      orchestrator.addContextProvider(this.waiter.contextProvider),
      orchestrator.addContextProvider(this.contextProvider),
      orchestrator.addGate(this.writerGate),
      hub.subscribe({ event: (_seq, event) => this.onEvent(event) }),
    ];
    orchestrator.setHelperQuestionHandler(this.onQuestion);
    // Items of helpers that a restart cut off before the service was attached.
    for (const run of this.deps.store.runs.listByStatus(["interrupted"])) {
      if (run.parentRunId !== null && run.helper) this.syncItem(run.id);
    }
  }

  detach(): void {
    if (!this.attached) return;
    this.attached = false;
    for (const remove of this.removers) remove();
    this.removers = [];
    this.deps.orchestrator.setHelperQuestionHandler(null);
    for (const { timer } of this.taken.values()) this.deps.clock.clearTimeout(timer);
    this.taken.clear();
    this.askedRuns.clear();
    this.claims.clear();
    this.stranded.clear();
    this.cardLabels.clear();
    for (const watch of this.watches) watch.open = false;
    this.watches.clear();
  }

  // ---- helpers_models ----

  /** Every provider with its state. A ready one carries its short model list. */
  async listModels(
    botId: string,
    search?: string,
    runId?: string | null,
  ): Promise<HelperModelsView> {
    const { store, settings } = this.deps;
    const bot = this.requireBot(botId);
    const run = runId ? store.runs.get(runId) : null;
    const providers = await Promise.all(
      store.connections.list().map((c) => this.providerView(bot, c, search)),
    );
    providers.sort((a, b) => Number(b.yours) - Number(a.yours));
    return {
      helpersAllowed: bot.helpersAllowed,
      helpersOff: bot.helpersAllowed
        ? null
        : `Helpers are switched off for ${bot.name}. helper_run will refuse until the user switches them on in your details. Do the work yourself.`,
      you: { connectionId: bot.connectionId, model: bot.model },
      limits: {
        atOnce: settings().maxHelpersPerBot,
        unfinished: this.unfinished(bot.id),
        perJob: HELPERS_PER_JOB,
        usedInJob: run && run.botId === bot.id ? this.usedInJob(run) : null,
      },
      providers,
    };
  }

  private async providerView(
    bot: Bot,
    connection: Connection,
    search: string | undefined,
  ): Promise<HelperProviderView> {
    const yours = connection.id === bot.connectionId;
    const problem = this.unavailable(bot, connection);
    const base: HelperProviderView = {
      connectionId: connection.id,
      name: nameOf(connection),
      yours,
      state: problem ? "unavailable" : "ready",
      reason: problem?.reason ?? null,
      why: problem?.why ?? null,
      billing: this.deps.models.billing(connection, null).text,
      models: [],
      moreModels: 0,
      anyModel: false,
      modelsError: null,
    };
    if (problem) return base;
    if (connection.capabilities.modelList === "none") return { ...base, anyModel: true };
    try {
      const short = await this.deps.models.shortList(connection.id, search);
      let list = short.models;
      let more = short.more;
      // The bot's own model is always shown on its own provider.
      if (yours && !search && bot.model && !list.some((m) => m.id === bot.model)) {
        const own = (await this.deps.models.list(connection.id)).find((m) => m.id === bot.model);
        if (own) {
          list = [own, ...list];
          more = Math.max(0, more - 1);
        }
      }
      const isYours = (m: ModelInfo) => yours && (bot.model ? m.id === bot.model : m.isDefault);
      return {
        ...base,
        moreModels: more,
        models: list.map((m) => ({
          id: m.id,
          label: m.label,
          efforts: m.efforts,
          defaultEffort: m.defaultEffort,
          isDefault: m.isDefault,
          tags: m.tags,
          yours: isYours(m),
        })),
      };
    } catch (error) {
      return { ...base, modelsError: messageOf(error) };
    }
  }

  // ---- helper_run ----

  /**
   * Starts a helper for the bot's active run `parentRunId`. Every check happens before anything
   * starts. With `wait` on (the default) it returns the result, a question, or at 4 minutes the
   * "comes later" note. With `wait` off it returns the helper's id at once.
   */
  async start(
    parentRunId: string,
    request: HelperRequest,
    options: HelperWaitOptions = {},
  ): Promise<ToolText> {
    const deadline = this.deadline(options);
    const wait = request.wait ?? true;
    const parent = this.activeParent(parentRunId);
    if (!parent) return { text: NO_RUN, isError: true };
    const bot = this.requireBot(parent.botId);
    const requestId = request.requestId?.trim() || null;

    // The same requestId returns the same helper and starts nothing new.
    const again = requestId ? this.byRequest(parent, requestId) : null;
    if (again) return this.afterStart(again, parent, wait, options, deadline, true);
    if (requestId && this.spendRequests.has(`${bot.id}:${requestId}`)) {
      return {
        text: "That helper is waiting for the user to allow its cost. If they allow it, it starts and its result comes later. Do not ask again.",
        isError: false,
      };
    }

    const planned = await this.plan(bot, {
      brief: request.brief,
      title: request.title,
      connectionId: request.connectionId,
      model: request.model,
      effort: request.effort,
      role: request.role ?? "do",
      mayChangeFiles: request.mayChangeFiles ?? false,
    });
    if (!("connection" in planned)) return this.refuse(bot, parentRunId, planned);
    const current = this.activeParent(parentRunId);
    if (!current) return { text: NO_RUN, isError: true };
    // Another call with the same requestId may have started it while the model list was read.
    const raced = requestId ? this.byRequest(current, requestId) : null;
    if (raced) return this.afterStart(raced, current, wait, options, deadline, true);
    const limited = this.limits(bot, current);
    if (limited) return this.refuse(bot, parentRunId, limited);

    if (planned.billing.kind === "api_key") {
      return this.startAfterCard(bot, current, planned, requestId, wait, options, deadline);
    }
    const launched = this.launch(bot, current, planned, {
      triggerRef: requestId ? `${REQUEST_REF}${requestId}` : null,
      aboutItemId: null,
    });
    if ("code" in launched) return this.refuse(bot, parentRunId, launched);
    return this.afterStart(launched, current, wait, options, deadline, false);
  }

  /** A provider billed per token asks first: a `subagent` card that names it and the billing. */
  private async startAfterCard(
    bot: Bot,
    parent: RunRecord,
    plan: Plan,
    requestId: string | null,
    wait: boolean,
    options: HelperWaitOptions,
    deadline: number,
  ): Promise<ToolText> {
    const { orchestrator, clock } = this.deps;
    const label = labelOf(plan.provider, plan.model);
    const card = orchestrator.openToolApproval(parent.id, {
      toolKind: "subagent",
      title: `Start a helper on ${label}: ${plan.title}`,
      // The detail names the provider and its billing, not the model, so Always allow covers
      // this bot and this provider (master plan 4.20).
      detail: `Helper on ${plan.provider} [${plan.connection.id}]\n${plan.billing.text}`,
      warning: `${label} is billed per token to your API key. This helper may cost money.`,
      canAlwaysAllow: true,
    });
    const triggerRef = requestId ? `${REQUEST_REF}${requestId}` : null;
    if (!card.approval) {
      // A rule for this bot decided at once.
      const outcome = await card.outcome;
      if (outcome.status !== "allowed") {
        return this.refuse(bot, parent.id, {
          code: "denied",
          sentence: `A rule for ${bot.name} refuses helpers on ${plan.provider}.`,
        });
      }
      const launched = this.launch(bot, parent, plan, { triggerRef, aboutItemId: null });
      if ("code" in launched) return this.refuse(bot, parent.id, launched);
      return this.afterStart(launched, parent, wait, options, deadline, false);
    }

    const approvalId = card.approval.id;
    const key = requestId ? `${bot.id}:${requestId}` : null;
    const open = this.spending.get(bot.id) ?? new Set<string>();
    open.add(approvalId);
    this.spending.set(bot.id, open);
    if (key) this.spendRequests.set(key, approvalId);
    const state: { launched: RunRecord | null } = { launched: null };

    const waited = await this.waiter.waitOrLater(
      {
        botId: bot.id,
        runId: parent.id,
        ref: approvalId,
        holdMs: wait ? Math.max(0, deadline - clock.now()) : 0,
        ...(options.signal ? { signal: options.signal } : {}),
      },
      card.outcome,
      (outcome, late): FollowUp | null => {
        this.spending.get(bot.id)?.delete(approvalId);
        if (key) this.spendRequests.delete(key);
        if (outcome.status === "allowed") {
          const launched = this.launchAfterCard(bot, parent.id, plan, triggerRef, late);
          if ("code" in launched) {
            return late
              ? {
                  text: `The user allowed the helper on ${label} ("${plan.title}"), but it did not start: ${launched.sentence}`,
                  contextLine: "This is about a helper you asked for in an earlier turn.",
                }
              : {
                  text: refusalText(launched.code, launched.sentence, launched.advice),
                  isError: true,
                };
          }
          state.launched = launched;
          // The result comes later through the reply run of its job.
          return late ? null : { text: "started" };
        }
        if (outcome.status === "denied") {
          return late
            ? {
                text: `The user said no to the helper on ${label} ("${plan.title}"). Nothing was started.`,
                contextLine:
                  "This is the user's answer to the cost card of a helper you asked for.",
              }
            : {
                text: refusalText(
                  "denied",
                  `The user said no to a helper on ${label}.`,
                  "Nothing was started. Do not ask again for the same helper.",
                ),
                isError: true,
              };
        }
        return late
          ? null
          : {
              text: refusalText(
                "denied",
                "The cost card was closed without an answer.",
                "Nothing started.",
              ),
              isError: true,
            };
      },
    );
    if (waited.late) {
      return {
        text: wait
          ? `${laterNote("The user's answer to the cost card")} If they allow it, the helper starts then and its result comes later.`
          : `${label} is billed per token, so the user must allow this helper first. If they allow it, the helper starts, and its result comes later as a new message to you. Carry on, or finish your turn.`,
        isError: false,
      };
    }
    const launched = state.launched;
    if (launched) return this.afterStart(launched, parent, wait, options, deadline, false);
    const outcome = waited.outcome ?? { text: "Nothing started.", isError: true };
    return { text: outcome.text, isError: outcome.isError ?? false };
  }

  /** The user allowed the cost. The limits are checked again, since time has passed. */
  private launchAfterCard(
    bot: Bot,
    parentRunId: string,
    plan: Plan,
    triggerRef: string | null,
    late: boolean,
  ): RunRecord | Refusal {
    const parent = this.deps.store.runs.get(parentRunId);
    // A run that was stopped or failed takes its work along: nothing would receive the result.
    if (!parent || (!isOpen(parent.status) && parent.status !== "completed")) {
      return { code: "no_run", sentence: "The run that asked for it has stopped." };
    }
    if (!late && !isOpen(parent.status)) return { code: "no_run", sentence: NO_RUN };
    const limited = this.limits(bot, parent);
    if (limited) return limited;
    return this.launch(bot, parent, plan, { triggerRef, aboutItemId: null });
  }

  private afterStart(
    run: RunRecord,
    parent: RunRecord,
    wait: boolean,
    options: HelperWaitOptions,
    deadline: number,
    again: boolean,
  ): Promise<ToolText> | ToolText {
    if (wait) return this.waitFor("run", parent.botId, parent.id, [run.id], options, deadline);
    const view = this.viewOf(run);
    const label = labelOf(view.provider, view.model);
    const opening = again
      ? `This requestId already started helper ${run.id} ("${view.title}") on ${label}. Nothing new was started.`
      : `Started helper ${run.id} ("${view.title}") on ${label}, role ${run.helper?.role}, ${run.permissionMode === "read_only" ? "read only" : "may change files"}.`;
    const held = this.writerHeld.has(run.id) ? ` ${WRITER_WAIT}` : "";
    return {
      text: `${opening}${held} Collect it with helper_status, or its result comes as a new message after your turn ends.`,
      isError: false,
    };
  }

  // ---- checks ----

  /**
   * The checks that need no count, in the order of the packet: the Helpers switch, the
   * provider, the model, the effort, and the mode. The exact-model rule lives here.
   */
  private async plan(
    bot: Bot,
    input: {
      brief: string;
      title: string | undefined;
      connectionId: string | undefined;
      model: string | undefined;
      effort: string | undefined;
      role: HelperRole;
      mayChangeFiles: boolean;
    },
  ): Promise<Plan | Refusal> {
    const { store, models } = this.deps;
    if (!bot.helpersAllowed) {
      return {
        code: "helpers_off",
        sentence: `Helpers are switched off for ${bot.name}.`,
        advice: "The user can switch them on in your details. Do the work yourself.",
      };
    }
    const connectionId = input.connectionId ?? bot.connectionId;
    const connection = store.connections.get(connectionId);
    const problem = this.unavailable(bot, connection, connectionId);
    if (problem || !connection) {
      return {
        code: "provider_unavailable",
        sentence: problem?.why ?? "That provider cannot be used.",
        advice: "Tell the user. Do not start a helper on another provider in its place.",
        noteRef: connectionId,
      };
    }
    const provider = nameOf(connection);
    const ownModel = input.connectionId === undefined && input.model === undefined;
    const anyModel = connection.capabilities.modelList === "none";
    let list: ModelInfo[] | null = null;
    let listError: string | null = null;
    if (!anyModel) {
      try {
        list = await models.list(connection.id);
      } catch (error) {
        listError = messageOf(error);
      }
    }

    let model: string | null;
    let modelInfo: ModelInfo | null = null;
    if (input.model !== undefined) {
      model = input.model;
      if (!anyModel) {
        if (!list) {
          return {
            code: "model_unavailable",
            sentence: `KivoBot could not read ${provider}'s model list, so the model "${input.model}" could not be checked.`,
            advice: "Try again in a moment, or tell the user.",
            noteRef: connection.id,
          };
        }
        modelInfo = list.find((m) => m.id === input.model) ?? null;
        if (!modelInfo) {
          return {
            code: "model_unavailable",
            sentence: `${provider} has no model called "${input.model}".`,
            advice:
              "Call helpers_models to see its models. Do not use another model in its place without asking the user.",
            noteRef: connection.id,
          };
        }
      }
    } else if (ownModel) {
      // Nothing named: the bot's own provider and model.
      modelInfo = list?.find((m) => (bot.model ? m.id === bot.model : m.isDefault)) ?? null;
      model = bot.model ?? modelInfo?.id ?? null;
    } else {
      // A provider and no model: that provider's default model.
      modelInfo = list?.find((m) => m.isDefault) ?? null;
      model = modelInfo?.id ?? null;
    }
    if (listError) this.deps.log.warn("helpers.models_unread", { connectionId: connection.id });

    let effort: string | null = input.effort ?? null;
    if (effort === null && ownModel) effort = bot.effort;
    if (input.effort !== undefined && modelInfo && !modelInfo.efforts.includes(input.effort)) {
      return {
        code: "effort_unavailable",
        sentence:
          modelInfo.efforts.length > 0
            ? `${modelInfo.id} has no effort level "${input.effort}". Its levels: ${modelInfo.efforts.join(", ")}.`
            : `${modelInfo.id} takes no effort level.`,
        advice: "Leave effort out, or pick one of its levels.",
      };
    }

    const mayChangeFiles = input.role === "do" && input.mayChangeFiles;
    if (mayChangeFiles && bot.permissionMode === "read_only") {
      return {
        code: "mode_escalation",
        sentence: `${bot.name} is in Read only mode, so it cannot start a helper that changes files.`,
        advice: "Start it with mayChangeFiles off, or ask the user to change your mode.",
      };
    }
    return {
      connection,
      provider,
      model,
      modelInfo,
      effort,
      role: input.role,
      mayChangeFiles,
      title: titleOf(input.brief, input.title),
      brief: input.brief,
      billing: models.billing(connection, modelInfo),
    };
  }

  /** The count limits: helpers at once for the bot, and helpers in one job (not for reviews). */
  private limits(bot: Bot, parent: RunRecord | null): Refusal | null {
    const atOnce = this.deps.settings().maxHelpersPerBot;
    if (this.unfinished(bot.id) >= atOnce) {
      return {
        code: "too_many_helpers",
        sentence: `${bot.name} already has ${atOnce} helpers that have not finished, the most at one time.`,
        advice: "Wait for one with helper_status, or stop one with helper_cancel.",
      };
    }
    if (parent && this.usedInJob(parent) >= HELPERS_PER_JOB) {
      return {
        code: "job_limit",
        sentence: `This job has already used ${HELPERS_PER_JOB} helpers, the most one job can use.`,
        advice: "Finish with what you have, and say what is still open.",
      };
    }
    return null;
  }

  /** Why a provider cannot be used by this bot's helpers, or null when it can. */
  private unavailable(
    bot: Bot,
    connection: Connection | null,
    id = connection?.id ?? "",
  ): { reason: UnavailableReason; why: string } | null {
    if (!connection) {
      return {
        reason: "removed",
        why: `There is no provider called "${id}". Call helpers_models to see the providers.`,
      };
    }
    const name = nameOf(connection);
    if (!connection.enabled) {
      return { reason: "switched_off", why: `${name} is switched off in Providers.` };
    }
    switch (connection.state) {
      case "connected":
      case "untested_version":
        break;
      case "not_installed":
        return { reason: "not_installed", why: `${name} is not installed on this Mac.` };
      case "needs_sign_in":
        return { reason: "not_signed_in", why: `${name} is not signed in.` };
      case "checking":
        return {
          reason: "checking",
          why: `${name} is still being checked. Try again in a moment.`,
        };
      default:
        return {
          reason: "error",
          why: `${name} reported an error${connection.error ? `: ${connection.error.replace(/\.$/, "")}` : ""}.`,
        };
    }
    if (bot.helperConnectionIds !== null && !bot.helperConnectionIds.includes(connection.id)) {
      return {
        reason: "not_allowed",
        why: `${name} is not allowed for ${bot.name}'s helpers. The user can allow it in ${bot.name}'s details.`,
      };
    }
    return null;
  }

  /** The bot's helpers that have not finished, and cost cards that may start one. */
  private unfinished(botId: string): number {
    const runs = this.deps.store.runs
      .listByStatus(["queued", ...ACTIVE_STATUSES])
      .filter((r) => r.botId === botId && r.parentRunId !== null).length;
    return runs + (this.spending.get(botId)?.size ?? 0);
  }

  /**
   * The runs of one job: the run that the user, a routine, or another bot started, and the
   * `reply` runs its helpers caused. A helpers' reply run points at the run whose helpers it
   * reports on, so the chain is walked up from the newest.
   */
  private jobOf(run: RunRecord): RunRecord[] {
    const chain: RunRecord[] = [run];
    let current = run;
    for (let i = 0; i < 64; i++) {
      if (current.trigger !== "reply" || !current.triggerRef) break;
      const before = this.deps.store.runs.get(current.triggerRef);
      if (!before || before.botId !== current.botId || before.parentRunId !== null) break;
      chain.push(before);
      current = before;
    }
    return chain;
  }

  private usedInJob(run: RunRecord): number {
    let n = 0;
    for (const r of this.jobOf(run)) {
      n += this.deps.store.runs.listChildren(r.id).filter((c) => !isReview(c)).length;
    }
    return n;
  }

  private byRequest(parent: RunRecord, requestId: string): RunRecord | null {
    const ref = `${REQUEST_REF}${requestId}`;
    for (const run of this.jobOf(parent)) {
      const hit = this.deps.store.runs.listChildren(run.id).find((c) => c.triggerRef === ref);
      if (hit) return hit;
    }
    return null;
  }

  private refuse(bot: Bot, runId: string | null, refusal: Refusal): ToolText {
    if (refusal.noteRef !== undefined) {
      const { store, hub, orchestrator } = this.deps;
      hub.commit((emit) => {
        const note = makeNote(
          "helper_unavailable",
          refusal.sentence,
          { botId: bot.id, runId, sessionId: null },
          orchestrator.itemTime(bot.id),
          refusal.noteRef ?? null,
        );
        store.items.insert(note);
        emit({ type: "item.added", item: note });
      });
    }
    return { text: refusalText(refusal.code, refusal.sentence, refusal.advice), isError: true };
  }

  // ---- starting ----

  /** The child run (T07), with the helper prompt and the brief, and its item in the chat. */
  private launch(
    bot: Bot,
    parent: RunRecord,
    plan: Plan,
    extra: { triggerRef: string | null; aboutItemId: string | null },
  ): RunRecord | Refusal {
    const { store, hub, orchestrator } = this.deps;
    let run: RunRecord;
    try {
      run = orchestrator.startRun({
        botId: bot.id,
        trigger: "helper",
        request: plan.brief,
        triggerRef: extra.triggerRef,
        parentRunId: parent.id,
        helper: {
          connectionId: plan.connection.id,
          model: plan.model,
          effort: plan.effort,
          role: plan.role,
          title: plan.title,
          mayChangeFiles: plan.mayChangeFiles,
        },
        session: {
          connectionId: plan.connection.id,
          model: plan.model,
          effort: plan.effort,
          instructions: buildHelperInstructions(plan.role, bot.workspacePath, plan.mayChangeFiles),
        },
      });
    } catch (error) {
      if (error instanceof CoreError && error.code === "invalid") {
        return { code: "mode_escalation", sentence: error.message };
      }
      throw error;
    }
    const current = store.runs.get(run.id) ?? run;
    const item = hub.commit((emit) => {
      const made = makeItem(
        "helper",
        { botId: bot.id, runId: parent.id, sessionId: null },
        {
          helperRunId: run.id,
          title: plan.title,
          providerLabel: plan.provider,
          model: plan.model,
          role: plan.role,
          status: current.status,
          resultPreview: this.previewFor(current),
          aboutItemId: extra.aboutItemId,
        },
        orchestrator.itemTime(bot.id),
      );
      store.items.insert(made);
      emit({ type: "item.added", item: made });
      return made;
    });
    if (!isEnded(current.status)) {
      this.itemIds.set(run.id, item.id);
      const modelLabel = plan.modelInfo?.label.trim();
      if (plan.model && modelLabel && modelLabel !== plan.model) {
        this.cardLabels.set(run.id, {
          model: plan.model,
          label: labelOf(plan.provider, modelLabel),
        });
      }
    }
    this.track(current);
    return current;
  }

  /** Ids and names only: never the brief, the result, or an answer (master plan 7.5). */
  private auditDetail(run: RunRecord): Record<string, unknown> {
    return {
      helperRunId: run.id,
      parentRunId: run.parentRunId,
      connectionId: run.helper?.connectionId ?? null,
      model: run.helper?.model ?? null,
      role: run.helper?.role ?? null,
      secondOpinion: isReview(run),
    };
  }

  // ---- helper_status ----

  /**
   * The state and result of one to eight of the bot's helpers. With `wait` it returns when all
   * of them have finished, when one asks a question, or at 4 minutes with the state of each.
   */
  async status(
    botId: string,
    helperIds: readonly string[],
    options: HelperCallOptions = {},
  ): Promise<ToolText> {
    const deadline = this.deadline(options);
    const ids = [...new Set(helperIds.map((id) => id.trim()).filter((id) => id.length > 0))];
    if (ids.length === 0 || ids.length > STATUS_IDS_MAX) {
      return { text: `Name one to ${STATUS_IDS_MAX} helper ids.`, isError: true };
    }
    const unknown = ids.find((id) => !this.ownHelper(botId, id));
    if (unknown) return { text: `You have no helper with the id ${unknown}.`, isError: true };
    if (!options.wait) return { text: this.report(ids), isError: false };
    const run = options.runId ? this.activeParent(options.runId) : null;
    if (!run || run.botId !== botId) {
      return {
        text: `${this.report(ids)}\n\nNot waiting: no run of yours is active on this session.`,
        isError: false,
      };
    }
    return this.waitFor("status", botId, run.id, ids, options, deadline);
  }

  // ---- helper_answer ----

  /**
   * Answers a helper's question, or passes it to the user. The first answer wins: when the
   * user answered first, the bot is told and given the user's answer. An approval is never the
   * bot's to give. With `wait` (the default) it then waits for that helper as `helper_run` does.
   */
  async answer(
    botId: string,
    helperId: string,
    reply: HelperReply,
    options: HelperCallOptions = {},
  ): Promise<ToolText> {
    const { store, orchestrator, clock } = this.deps;
    const deadline = this.deadline(options);
    const helper = this.ownHelper(botId, helperId);
    if (!helper) return { text: `You have no helper with the id ${helperId}.`, isError: true };
    const view = this.viewOf(helper);
    const questions = store.questions.listForRun(helper.id);
    const open = questions.filter((q) => q.status === "with_bot" || q.status === "pending").at(-1);
    let text: string;
    if (!open) {
      const last = questions.at(-1);
      if (last?.status === "answered" && last.answeredBy === "user") {
        text = this.userAnswered(last);
      } else if (store.approvals.listForRun(helper.id).some((a) => a.status === "pending")) {
        return {
          text: "That helper is waiting for the user to approve something. Only the user can decide an approval, so there is nothing for you to answer.",
          isError: true,
        };
      } else {
        return { text: `Helper ${helper.id} has no open question.`, isError: true };
      }
    } else if ("askUser" in reply) {
      if (open.status === "with_bot") {
        this.forgetTaken(open.id);
        orchestrator.releaseQuestion(open.id);
        text =
          "Passed to the user. The question is a card in the chat now. The helper waits for their answer.";
      } else {
        text = "The question is already with the user. The helper waits for their answer.";
      }
    } else {
      const answered = await orchestrator
        .answerQuestion(open.id, normalizeAnswers(reply.answers), "bot")
        .then(
          () => null,
          (error: unknown) => error,
        );
      const latest = store.questions.get(open.id);
      if (answered === null) {
        this.forgetTaken(open.id);
        store.auditLog.append({
          at: iso(clock.now()),
          action: "helper.question_answered",
          botId,
          detail: { helperRunId: helper.id, questionId: open.id },
        });
        text = `Answered. The helper on ${labelOf(view.provider, view.model)} continues.`;
      } else if (latest?.status === "answered" && latest.answeredBy === "user") {
        text = this.userAnswered(latest);
      } else {
        return { text: messageOf(answered), isError: true };
      }
    }
    return this.thenWait(text, botId, helper, options, deadline);
  }

  private async thenWait(
    text: string,
    botId: string,
    helper: RunRecord,
    options: HelperCallOptions,
    deadline: number,
  ): Promise<ToolText> {
    const wait = options.wait ?? true;
    const run = wait && options.runId ? this.activeParent(options.runId) : null;
    if (!run || run.botId !== botId) return { text, isError: false };
    const waited = await this.waitFor("answer", botId, run.id, [helper.id], options, deadline);
    return { text: `${text}\n\n${waited.text}`, isError: waited.isError };
  }

  private userAnswered(question: QuestionRecord): string {
    return `The user already answered that question, so your answer was not used.\n${answersText(question.questions, question.answers)}`;
  }

  // ---- helper_cancel ----

  /** Stops a helper. With `botId`, only that bot's own helper. */
  cancel(helperId: string, botId?: string): ToolText {
    const { store, orchestrator } = this.deps;
    const run = botId ? this.ownHelper(botId, helperId) : store.runs.get(helperId);
    if (!run || run.parentRunId === null || !run.helper) {
      return { text: `There is no helper with the id ${helperId}.`, isError: true };
    }
    const view = this.viewOf(run);
    if (!isOpen(run.status)) {
      return { text: `Helper ${run.id} has already ended (${run.status}).`, isError: false };
    }
    // The bot stopped it itself, so its missing result is not reported later.
    if (botId) this.markDelivered([run]);
    orchestrator.stopRun(run.id);
    return {
      text: `Stopping helper ${run.id} ("${view.title}") on ${labelOf(view.provider, view.model)}. It ends as cancelled, with no result.`,
      isError: false,
    };
  }

  // ---- helpers.review ----

  /**
   * A second opinion on one bot message (master plan 4.20): a Read only `review` helper on the
   * chosen model. KivoBot writes the brief. The result is never delivered to the bot, and a
   * question from it always goes to the user. The same checks apply, except the job limit.
   */
  async review(
    itemId: string,
    connectionId: string,
    model?: string,
    effort?: string,
  ): Promise<RunRecord> {
    const { store } = this.deps;
    const item = store.items.get(itemId);
    if (item?.kind !== "bot_message" || item.fromHelper) {
      throw new CoreError("invalid", "Pick one of the bot's own messages to check.");
    }
    const parent = item.runId ? store.runs.get(item.runId) : null;
    if (!parent || parent.parentRunId !== null) {
      throw new CoreError("invalid", "This message has no run to check.");
    }
    const bot = this.requireBot(item.botId);
    const planned = await this.plan(bot, {
      brief: buildReviewBrief(bot.name, this.requestOf(parent), item.text),
      title: `Second opinion on ${bot.name}'s answer`,
      connectionId,
      model,
      effort,
      role: "review",
      mayChangeFiles: false,
    });
    if (!("connection" in planned)) throw reviewError(planned);
    const limited = this.limits(bot, null);
    if (limited) throw reviewError(limited);
    const launched = this.launch(bot, parent, planned, {
      triggerRef: `${REVIEW_REF}${item.id}`,
      aboutItemId: item.id,
    });
    if ("code" in launched) throw reviewError(launched);
    return launched;
  }

  // ---- "Ask once" (T33) ----

  /**
   * "Ask once" from the model picker (T33): the user's message goes to a one-off `do` helper
   * on the chosen provider and model, and the bot stays on its own. The message shows in the
   * chat with the helper's block under it. As with a second opinion, the result is not sent to
   * the bot, a question from the helper goes to the user, and the job limit does not apply.
   *
   * - The helper may change files when the bot's mode allows it, as the bot itself could. While
   *   the bot has a run going, it runs Read only, so two agents never write the same folder,
   *   and a note in the chat says so.
   * - A provider billed per token needs `costAllowed`: the user has seen the cost warning that
   *   a helper's cost card shows (4.20).
   * - The message, its run, and the helper start in one transaction. If the helper cannot
   *   start, nothing is kept, and a retry with the same client id starts afresh.
   */
  async askOnce(input: {
    botId: string;
    text: string;
    clientId: string;
    connectionId: string;
    model?: string | undefined;
    effort?: string | undefined;
    costAllowed?: boolean | undefined;
  }): Promise<{ item: Item; run: RunRecord }> {
    const { store, hub, clock, orchestrator } = this.deps;
    const bot = this.requireBot(input.botId);
    const again = this.onceByClient(bot.id, input);
    if (again) return again;
    const planned = await this.plan(bot, {
      brief: input.text,
      title: undefined,
      connectionId: input.connectionId,
      model: input.model,
      effort: input.effort,
      role: "do",
      mayChangeFiles: bot.permissionMode !== "read_only",
    });
    if (!("connection" in planned)) throw reviewError(planned);
    // Another call with the same client id may have finished while the model list was read.
    const raced = this.onceByClient(bot.id, input);
    if (raced) return raced;
    if (planned.billing.kind === "api_key" && !input.costAllowed) {
      throw new CoreError(
        "invalid",
        `${labelOf(planned.provider, planned.modelInfo?.label ?? planned.model)} is billed per token to your API key. Allow the cost first.`,
      );
    }
    const limited = this.limits(bot, null);
    if (limited) throw reviewError(limited);
    const readOnly = planned.mayChangeFiles && orchestrator.isActive(bot.id);
    const plan: Plan = readOnly ? { ...planned, mayChangeFiles: false } : planned;

    // The message has a run of its own, which is done at once and is the helper's parent. It
    // never reaches the bot's engine and is not on the team board (no end time).
    const now = clock.now();
    const parent: RunRecord = {
      id: newId(now),
      botId: bot.id,
      sessionId: null,
      trigger: "user",
      triggerRef: null,
      status: "completed",
      model: bot.model,
      effort: bot.effort,
      permissionMode: bot.permissionMode,
      error: null,
      usage: null,
      queuedAt: iso(now),
      startedAt: null,
      endedAt: null,
      parentRunId: null,
      helper: null,
      request: input.text,
      connectionId: null,
      priority: 0,
      attempt: 0,
      clientId: input.clientId,
    };
    const session = store.sessions.current(bot.id, "bot");
    const owner = { botId: bot.id, runId: parent.id, sessionId: session?.id ?? null };
    const item = makeItem(
      "user_message",
      owner,
      { text: input.text, queued: false },
      orchestrator.itemTime(bot.id),
    );
    parent.triggerRef = item.id;
    const run = hub.commit((emit) => {
      store.runs.insert(parent);
      store.items.insert(item);
      emit({ type: "run.updated", run: toRun(parent) });
      emit({ type: "item.added", item });
      if (readOnly) {
        const note = makeNote(
          "helper_read_only",
          `${bot.name} is working in this folder, so ${labelOf(plan.provider, plan.modelInfo?.label ?? plan.model)} answers Read only this time. It cannot change files.`,
          owner,
          orchestrator.itemTime(bot.id),
          plan.connection.id,
        );
        store.items.insert(note);
        emit({ type: "item.added", item: note });
      }
      const launched = this.launch(bot, parent, plan, {
        triggerRef: `${ONCE_REF}${item.id}`,
        aboutItemId: null,
      });
      // A throw here rolls back the message and its run with everything else.
      if ("code" in launched) throw reviewError(launched);
      return launched;
    });
    return { item, run };
  }

  /**
   * The message and helper an earlier `askOnce` with this client id made, or null. The same
   * client id for another model is refused, so a retry never returns the wrong helper.
   */
  private onceByClient(
    botId: string,
    input: { clientId: string; connectionId: string; model?: string | undefined },
  ): { item: Item; run: RunRecord } | null {
    const { store } = this.deps;
    const existing = store.runs.findByClientId(botId, input.clientId);
    if (!existing) return null;
    const item = existing.triggerRef ? store.items.get(existing.triggerRef) : null;
    const helper = store.runs
      .listChildren(existing.id)
      .find((c) => c.triggerRef?.startsWith(ONCE_REF));
    if (!item || !helper?.helper) {
      throw new CoreError("conflict", "That message was already sent.");
    }
    const same =
      helper.helper.connectionId === input.connectionId &&
      (input.model === undefined || helper.helper.model === input.model);
    if (!same) {
      throw new CoreError(
        "conflict",
        "That message already went to another model. Send it again as a new message.",
      );
    }
    return { item, run: helper };
  }

  /**
   * Stops the bot's "Ask once" helpers that are still queued or working. Stop on the bot
   * calls it, since those helpers have no run of the bot's to stop with (T33).
   */
  stopOnce(botId: string): number {
    const { store, orchestrator } = this.deps;
    const open = store.runs
      .listByStatus(["queued", ...ACTIVE_STATUSES])
      .filter((r) => r.botId === botId && r.triggerRef?.startsWith(ONCE_REF));
    for (const run of open) orchestrator.stopRun(run.id);
    return open.length;
  }

  // ---- waiting ----

  private deadline(options: HelperWaitOptions): number {
    const hold = Math.max(0, Math.min(options.holdMs ?? WAIT_LIMIT_MS, WAIT_LIMIT_MS));
    return this.deps.clock.now() + hold;
  }

  /**
   * Holds the call by the waiting rule until every helper has ended or one asks its bot a
   * question. A question that the bot already has returns at once.
   */
  private async waitFor(
    kind: "run" | "status" | "answer",
    botId: string,
    runId: string,
    ids: readonly string[],
    options: HelperWaitOptions,
    deadline: number,
  ): Promise<ToolText> {
    const { store, clock, orchestrator } = this.deps;
    const asked = this.withBot(ids);
    if (asked) return { text: this.askText(asked), isError: false };
    if (ids.every((id) => isEnded(store.runs.get(id)?.status ?? "completed"))) {
      return { text: this.report(ids), isError: false };
    }
    let settle: (outcome: WatchOutcome) => void = () => {};
    const outcome = new Promise<WatchOutcome>((resolve) => {
      settle = resolve;
    });
    const watch: Watch = {
      runId,
      helperIds: new Set(ids),
      open: true,
      resolve: (value) => {
        watch.open = false;
        settle(value);
      },
    };
    this.watches.add(watch);
    void Promise.all(ids.map((id) => orchestrator.whenEnded(id))).then(() =>
      watch.resolve({ kind: "ended" }),
    );
    const waited = await this.waiter.waitOrLater(
      {
        botId,
        runId,
        holdMs: Math.max(0, deadline - clock.now()),
        ...(options.signal ? { signal: options.signal } : {}),
      },
      outcome,
      (value, late): FollowUp | null => {
        if (late) {
          // Nobody waits any more: a question goes to the user, and results come in the
          // reply run of their job.
          if (value.kind === "question") this.release(value.questionId);
          return null;
        }
        if (value.kind === "question") {
          const question = store.questions.get(value.questionId);
          const helper = store.runs.get(value.helperId);
          if (question && helper) return { text: this.askText({ question, helper }) };
        }
        return { text: this.report(ids) };
      },
    );
    watch.open = false;
    this.watches.delete(watch);
    // A result this wait did not read goes out with the rest of its job.
    for (const parentId of new Set(ids.map((id) => store.runs.get(id)?.parentRunId ?? ""))) {
      if (parentId) void Promise.resolve().then(() => this.deliverLate(parentId));
    }
    if (!waited.late) return { text: waited.outcome?.text ?? this.report(ids), isError: false };
    if (kind === "status") {
      return {
        text: `${this.report(ids)}\n\nThe helpers that are still working keep going. Their results come later, as one new message to you after your turn ends. Do not start them again. Finish your turn now.`,
        isError: false,
      };
    }
    const first = ids[0] ?? "";
    return {
      text: `The helper ${first} keeps working. ${laterNote("Its result")}`,
      isError: false,
    };
  }

  /** The first question among these helpers that their bot has now. */
  private withBot(ids: readonly string[]): { question: QuestionRecord; helper: RunRecord } | null {
    const { store } = this.deps;
    for (const id of ids) {
      const helper = store.runs.get(id);
      const question = store.questions.listForRun(id).find((q) => q.status === "with_bot");
      if (helper && question) return { question, helper };
    }
    return null;
  }

  private askText(found: { question: QuestionRecord; helper: RunRecord }): string {
    return questionText(this.viewOf(found.helper), found.question.id, found.question.questions);
  }

  /**
   * The state of each helper. A result that is read here is marked delivered. A result that a
   * queued reply run carries is not given here.
   */
  private report(ids: readonly string[]): string {
    const { store } = this.deps;
    const parts: string[] = [];
    const read: RunRecord[] = [];
    for (const id of ids) {
      const run = store.runs.get(id);
      if (!run?.helper) continue;
      const view = this.viewOf(run);
      if (isEnded(run.status) && this.claimed(run.id)) {
        // A reply run that is queued carries this result. Giving it here would deliver it twice.
        parts.push(
          `Helper ${run.id} ("${view.title}") on ${labelOf(view.provider, view.model)}, role ${run.helper.role}: finished. Its result comes as a new message to you after this turn.`,
        );
        continue;
      }
      if (isEnded(run.status)) {
        parts.push(this.resultOf(run, view));
        read.push(run);
        continue;
      }
      parts.push(this.stateOf(run, view));
    }
    this.markDelivered(read);
    return parts.join("\n\n");
  }

  private stateOf(run: RunRecord, view: HelperView): string {
    const { store } = this.deps;
    const head = `Helper ${run.id} ("${view.title}") on ${labelOf(view.provider, view.model)}, role ${run.helper?.role}:`;
    const question = store.questions
      .listForRun(run.id)
      .find((q) => q.status === "with_bot" || q.status === "pending");
    if (question?.status === "with_bot") {
      return `${head} it has a question for you.\n${questionText(view, question.id, question.questions)}`;
    }
    if (question) return `${head} its question is with the user. It waits for their answer.`;
    const approval = store.approvals.listForRun(run.id).find((a) => a.status === "pending");
    if (approval) return `${head} it waits for the user to approve: ${approval.title}.`;
    if (run.status === "queued") {
      return `${head} waiting to start.${this.writerHeld.has(run.id) ? ` ${WRITER_WAIT}` : ""}`;
    }
    return `${head} working.`;
  }

  /** A result block for a helper that ended, or its reason and no result. */
  private resultOf(run: RunRecord, view: HelperView): string {
    if (run.status === "completed") {
      const text = this.lastText(run.id);
      if (text) return resultBlock(view, text);
    }
    return noResult(view, run.status, run.error?.message ?? null);
  }

  private markDelivered(runs: readonly RunRecord[]): void {
    const { store, hub } = this.deps;
    const fresh: RunRecord[] = [];
    for (const run of runs) {
      const current = store.runs.get(run.id);
      if (current?.helper && !current.helper.delivered) fresh.push(current);
    }
    if (fresh.length === 0) return;
    hub.commit((emit) => {
      for (const run of fresh) {
        if (!run.helper) continue;
        const next: RunRecord = { ...run, helper: { ...run.helper, delivered: true } };
        store.runs.update(next);
        emit({ type: "run.updated", run: toRun(next) });
      }
    });
  }

  // ---- a helper's question ----

  /**
   * Offered each question from a helper's run (T07). It takes the question when a run of the
   * bot waits for that helper: the wait returns it. A second opinion's question, and any
   * question nobody waits for, goes to the user.
   */
  private readonly onQuestion: HelperQuestionHandler = (question, run) => {
    if (!this.attached || isReview(run)) return false;
    const watch = [...this.watches].find((w) => w.open && w.helperIds.has(run.id));
    if (!watch) return false;
    const { clock } = this.deps;
    const timer = clock.setTimeout(() => this.release(question.id), QUESTION_WAIT_MS);
    this.taken.set(question.id, { helperRunId: run.id, parentRunId: watch.runId, timer });
    // The question goes to the user when the bot's run ends (`onEvent`).
    const asked = this.askedRuns.get(watch.runId) ?? new Set<string>();
    asked.add(question.id);
    this.askedRuns.set(watch.runId, asked);
    watch.resolve({ kind: "question", helperId: run.id, questionId: question.id });
    return true;
  };

  /** A question its bot has goes to the user. Nothing happens when it is no longer with the bot. */
  private release(questionId: string): void {
    this.forgetTaken(questionId);
    if (this.deps.store.questions.get(questionId)?.status !== "with_bot") return;
    try {
      this.deps.orchestrator.releaseQuestion(questionId);
    } catch (error) {
      this.deps.log.warn("helpers.release_failed", { questionId, message: messageOf(error) });
    }
  }

  private forgetTaken(questionId: string): void {
    const taken = this.taken.get(questionId);
    if (!taken) return;
    this.deps.clock.clearTimeout(taken.timer);
    this.taken.delete(questionId);
    const asked = this.askedRuns.get(taken.parentRunId);
    asked?.delete(questionId);
    if (asked?.size === 0) this.askedRuns.delete(taken.parentRunId);
  }

  /** The bot's run ended: the questions it had from its helpers go to the user. */
  private releaseAsked(runId: string): void {
    const asked = this.askedRuns.get(runId);
    if (!asked) return;
    this.askedRuns.delete(runId);
    for (const questionId of [...asked]) this.release(questionId);
  }

  // ---- one writer per folder ----

  /** Holds a queued helper that changes files while another one does in the same folder. */
  private readonly writerGate: RunGate = {
    name: "helper_writer",
    check: (run) => {
      if (!this.changesFiles(run)) return null;
      const folder = this.folderOf(run);
      const busy = this.deps.store.runs
        .listByStatus(ACTIVE_STATUSES)
        .some((r) => r.id !== run.id && this.changesFiles(r) && this.folderOf(r) === folder);
      if (!busy) return null;
      if (!this.writerHeld.has(run.id)) {
        this.writerHeld.add(run.id);
        this.scheduleSync(run.id);
      }
      return { reason: WRITER_WAIT };
    },
  };

  private changesFiles(run: RunRecord): boolean {
    return (
      run.parentRunId !== null &&
      run.helper?.role === "do" &&
      run.helper.mayChangeFiles &&
      run.permissionMode !== "read_only"
    );
  }

  /**
   * The real path of the bot's folder, so `/project`, `/project/.`, and a symbolic link to it
   * are one folder.
   */
  private folderOf(run: RunRecord): string | null {
    const path = this.deps.store.bots.get(run.botId)?.workspacePath;
    if (!path) return null;
    return resolvePath(path) ?? path;
  }

  // ---- the helper item and the end of a helper ----

  private onEvent(event: AppEvent): void {
    if (!this.attached) return;
    if (event.type === "approval.updated") {
      this.relabel("approval", event.approval.id, event.approval.runId);
      return;
    }
    if (event.type === "question.updated") {
      this.relabel("question", event.question.id, event.question.runId);
      return;
    }
    if (event.type !== "run.updated") return;
    if (event.run.trigger === "helper") {
      this.scheduleSync(event.run.id);
      return;
    }
    const runId = event.run.id;
    if (!isEnded(event.run.status) || !this.askedRuns.has(runId)) return;
    // After the event has gone out, as in `scheduleSync`.
    void Promise.resolve().then(() => {
      if (this.attached) this.releaseAsked(runId);
    });
  }

  /**
   * Updates the item after the event that changed the run has gone out, so every listener
   * hears the events in `seq` order.
   */
  private scheduleSync(runId: string): void {
    if (this.syncing.has(runId)) return;
    this.syncing.add(runId);
    void Promise.resolve().then(() => {
      this.syncing.delete(runId);
      if (this.attached) this.syncItem(runId);
    });
  }

  /** The item shows the run's status, and the first 280 characters of the result. */
  private syncItem(runId: string): void {
    const { store, hub, clock } = this.deps;
    const run = store.runs.get(runId);
    if (!run?.helper || run.parentRunId === null) return;
    if (run.status !== "queued") this.writerHeld.delete(run.id);
    const item = this.itemOf(run);
    // An ended helper's item changes no more, so its id is not kept.
    if (isEnded(run.status)) this.itemIds.delete(run.id);
    if (!item) return;
    const preview = this.previewFor(run);
    // The engine may name the real model after the helper started (`default` becomes the id).
    const model = run.helper.model;
    if (item.status === run.status && item.resultPreview === preview && item.model === model) {
      return;
    }
    const next: HelperItem = {
      ...item,
      status: run.status,
      resultPreview: preview,
      model,
      updatedAt: iso(clock.now()),
    };
    hub.commit((emit) => {
      store.items.update(next);
      emit({ type: "item.updated", item: next });
    });
  }

  private previewFor(run: RunRecord): string | null {
    if (run.status === "queued") return this.writerHeld.has(run.id) ? WRITER_WAIT : null;
    if (run.status !== "completed") return null;
    const text = this.lastText(run.id);
    return text ? text.slice(0, PREVIEW_MAX) : null;
  }

  private itemOf(run: RunRecord): HelperItem | null {
    const { store } = this.deps;
    const known = this.itemIds.get(run.id);
    const cached = known ? store.items.get(known) : null;
    if (cached?.kind === "helper") return cached;
    if (run.parentRunId === null) return null;
    const found = store.items
      .listForRun(run.parentRunId)
      .find((i): i is HelperItem => i.kind === "helper" && i.helperRunId === run.id);
    if (found && !isEnded(run.status)) this.itemIds.set(run.id, found.id);
    return found ?? null;
  }

  private track(run: RunRecord): void {
    const { orchestrator } = this.deps;
    if (!this.tracked.has(run.id)) {
      this.tracked.add(run.id);
      void orchestrator.whenEnded(run.id).then(() => this.onHelperEnded(run.id));
    }
    const parentId = run.parentRunId;
    if (parentId && !this.trackedParents.has(parentId)) {
      this.trackedParents.add(parentId);
      void orchestrator.whenEnded(parentId).then(() => {
        this.trackedParents.delete(parentId);
        this.deliverLate(parentId);
      });
    }
  }

  private onHelperEnded(runId: string): void {
    this.tracked.delete(runId);
    this.writerHeld.delete(runId);
    this.cardLabels.delete(runId);
    if (!this.attached) return;
    const { store, clock } = this.deps;
    for (const [questionId, taken] of this.taken) {
      if (taken.helperRunId === runId) this.forgetTaken(questionId);
    }
    this.syncItem(runId);
    const run = store.runs.get(runId);
    if (!run) return;
    store.auditLog.append({
      at: iso(clock.now()),
      action: "helper.ended",
      botId: run.botId,
      detail: { ...this.auditDetail(run), status: run.status },
    });
    if (run.parentRunId) this.deliverLate(run.parentRunId);
  }

  /**
   * Late results (master plan 4.20): when the bot's run has completed and its last helper has
   * finished, the results the bot has not read arrive together in one `reply` run. A run that
   * failed, was stopped, was cut off, or expired gets nothing.
   *
   * The results are marked delivered when the reply run's turn takes them (`takeReply`), not
   * here. Until then the reply run holds a claim on them, so nothing else delivers them. If
   * the reply run ends before its turn starts, they stay undelivered and the bot's next turn
   * carries them.
   */
  private deliverLate(parentRunId: string): void {
    if (!this.attached) return;
    const { store, orchestrator } = this.deps;
    const parent = store.runs.get(parentRunId);
    if (!parent) return;
    const due = this.dueOf(parent);
    if (due.length === 0) return;
    const blocks = due.map((run) => this.resultOf(run, this.viewOf(run)));
    const text = [
      due.length === 1
        ? "A helper you started earlier has finished."
        : `The ${due.length} helpers you started earlier have finished.`,
      "",
      blocks.join("\n\n"),
    ].join("\n");
    const replyId = this.waiter.queueReply(
      parent.botId,
      {
        text,
        contextLine:
          "These are the results of helpers you started in an earlier turn. Do not start them again. In your answer, say which model did what.",
      },
      parent.id,
      orchestrator.groupOf(parent.id),
    );
    // null: the bot was deleted, so nobody is left to receive them.
    if (!replyId) return;
    this.stranded.get(parent.botId)?.delete(parent.id);
    this.claims.set(replyId, {
      botId: parent.botId,
      parentRunId: parent.id,
      ids: due.map((run) => run.id),
    });
    void orchestrator.whenEnded(replyId).then(() => this.onReplyEnded(replyId));
  }

  /**
   * The results of this run's helpers that are ready to go to the bot: none while the run has
   * not completed or one of its helpers is still open. A run of the bot that waits for a
   * helper reads its result itself. A helper a restart cut off is named in the bot's next
   * turn instead (`contextProvider`). A result a queued reply run carries is left to it.
   */
  private dueOf(parent: RunRecord): RunRecord[] {
    if (parent.status !== "completed") return [];
    const children = this.deps.store.runs.listChildren(parent.id).filter((c) => !isReview(c));
    if (children.some((c) => isOpen(c.status))) return [];
    const watched = new Set(
      [...this.watches].filter((w) => w.open).flatMap((w) => [...w.helperIds]),
    );
    return children.filter(
      (c) =>
        c.helper &&
        !c.helper.delivered &&
        c.status !== "interrupted" &&
        !watched.has(c.id) &&
        !this.claimed(c.id),
    );
  }

  /** A reply run that is queued and has not started carries this helper's result. */
  private claimed(helperId: string): boolean {
    for (const claim of this.claims.values()) {
      if (claim.ids.includes(helperId)) return true;
    }
    return false;
  }

  /**
   * The reply run's turn starts and takes its results: now they are delivered. After a
   * restart the claim is gone, so the results are found from the stored runs: the helpers of
   * the run this reply reports on that had ended when the reply was queued.
   */
  private takeReply(run: RunRecord): void {
    const { store } = this.deps;
    const claim = this.claims.get(run.id);
    if (claim) {
      this.claims.delete(run.id);
      this.markDelivered(
        claim.ids.map((id) => store.runs.get(id)).filter((r): r is RunRecord => r != null),
      );
      return;
    }
    if (run.trigger !== "reply" || !run.triggerRef) return;
    const parent = store.runs.get(run.triggerRef);
    if (!parent || parent.botId !== run.botId || parent.parentRunId !== null) return;
    this.markDelivered(
      store.runs
        .listChildren(parent.id)
        .filter(
          (c) =>
            !isReview(c) &&
            c.status !== "interrupted" &&
            c.endedAt !== null &&
            c.endedAt <= run.queuedAt &&
            !this.claimed(c.id),
        ),
    );
  }

  /** A reply run that ended with its claim was never started: its results are still owed. */
  private onReplyEnded(replyId: string): void {
    const claim = this.claims.get(replyId);
    if (!claim) return;
    this.claims.delete(replyId);
    if (!this.attached) return;
    const owed = this.stranded.get(claim.botId) ?? new Set<string>();
    owed.add(claim.parentRunId);
    this.stranded.set(claim.botId, owed);
  }

  // ---- the turn context ----

  /**
   * Called when a turn of the bot builds its context. A helpers' reply run takes its results
   * here. After a restart, the turn gets one line that names the helpers that were cut off.
   * Results whose reply run never started come with the turn too.
   */
  readonly contextProvider: ContextProvider = (run, bot) => {
    if (run.parentRunId !== null) return null;
    this.takeReply(run);
    const lines = [...this.restartLines(bot), ...this.strandedLines(bot)];
    return lines.length > 0 ? { lines } : null;
  };

  /**
   * After a restart (T07 marks active helpers `interrupted`), the bot's next turn gets one line
   * that names them, with any finished result of their job it had not received.
   */
  private restartLines(bot: Bot): string[] {
    const { store } = this.deps;
    const cut = store.runs
      .listByStatus(["interrupted"])
      .filter(
        (r) =>
          r.botId === bot.id &&
          r.parentRunId !== null &&
          r.helper !== null &&
          !r.helper.delivered &&
          !isReview(r),
      );
    if (cut.length === 0) return [];
    const parents = new Set(cut.map((r) => r.parentRunId as string));
    const finished = [...parents]
      .flatMap((id) => store.runs.listChildren(id))
      .filter(
        (r) =>
          r.status === "completed" &&
          r.helper &&
          !r.helper.delivered &&
          !isReview(r) &&
          !this.claimed(r.id),
      );
    const names = cut
      .map((r) => {
        const view = this.viewOf(r);
        return `${r.id} ("${view.title}") on ${labelOf(view.provider, view.model)}`;
      })
      .join("; ");
    const lines = [
      `KivoBot restarted while ${cut.length === 1 ? "a helper of yours was" : "helpers of yours were"} working, so ${cut.length === 1 ? "it was" : "they were"} cut off with no result: ${names}. Do not say ${cut.length === 1 ? "that model" : "those models"} did the work.`,
    ];
    if (finished.length > 0) {
      lines.push(
        `Results from that job you had not received yet:\n${finished.map((r) => this.resultOf(r, this.viewOf(r))).join("\n\n")}`,
      );
    }
    this.markDelivered([...cut, ...finished]);
    return lines;
  }

  /** Results whose reply run ended before its turn started. This turn carries them. */
  private strandedLines(bot: Bot): string[] {
    const owed = this.stranded.get(bot.id);
    if (!owed) return [];
    this.stranded.delete(bot.id);
    const due: RunRecord[] = [];
    for (const parentId of owed) {
      const parent = this.deps.store.runs.get(parentId);
      // While a helper of that run is still open, `deliverLate` sends them all when it ends.
      if (parent) due.push(...this.dueOf(parent));
    }
    if (due.length === 0) return [];
    const blocks = due.map((r) => this.resultOf(r, this.viewOf(r)));
    this.markDelivered(due);
    return [
      `${due.length === 1 ? "A helper you started in an earlier turn has finished, and you have not received its result yet" : `${due.length} helpers you started in an earlier turn have finished, and you have not received their results yet`}. Do not start ${due.length === 1 ? "it" : "them"} again. In your answer, say which model did what.\n${blocks.join("\n\n")}`,
    ];
  }

  // ---- small parts ----

  private viewOf(run: RunRecord): HelperView {
    const connection = run.helper ? this.deps.store.connections.get(run.helper.connectionId) : null;
    return {
      helperId: run.id,
      title: run.helper?.title ?? "Helper",
      provider: connection ? nameOf(connection) : (run.helper?.connectionId ?? "Helper"),
      model: run.helper?.model ?? null,
    };
  }

  /** The bot's own helper, not a second opinion. */
  private ownHelper(botId: string, helperId: string): RunRecord | null {
    const run = this.deps.store.runs.get(helperId.trim());
    if (!run || run.botId !== botId || run.parentRunId === null || !run.helper) return null;
    return isReview(run) ? null : run;
  }

  private activeParent(runId: string): RunRecord | null {
    const run = this.deps.store.runs.get(runId);
    if (!run || run.parentRunId !== null || !ACTIVE_STATUSES.includes(run.status)) return null;
    return run;
  }

  private requireBot(botId: string): Bot {
    const bot = this.deps.store.bots.get(botId);
    if (!bot) throw notFound("That bot");
    return bot;
  }

  /**
   * What started a run, for a second opinion: the text of the run's user message, or the
   * request the run carries (a routine's instruction, another bot's message). Null when both
   * are empty.
   */
  private requestOf(run: RunRecord): string | null {
    for (const item of this.deps.store.items.listForRun(run.id)) {
      if (item.kind === "user_message" && item.text.trim().length > 0) return item.text.trim();
    }
    const request = run.request.trim();
    return request.length > 0 ? request : null;
  }

  /**
   * A card from a helper names the model by its label, as the helper block does. Core writes
   * the card with the model's id, so the card is corrected right after its event has gone out.
   */
  private relabel(kind: "approval" | "question", id: string, runId: string): void {
    const entry = this.cardLabels.get(runId);
    if (!entry) return;
    const label = entry.label;
    void Promise.resolve().then(() => {
      if (!this.attached) return;
      const { store, hub } = this.deps;
      // The engine named another model than the one asked for: the card keeps that one.
      if (store.runs.get(runId)?.helper?.model !== entry.model) return;
      if (kind === "approval") {
        const record = store.approvals.get(id);
        if (!record || record.helperLabel === null || record.helperLabel === label) return;
        const next = { ...record, helperLabel: label };
        hub.commit((emit) => {
          store.approvals.update(next);
          emit({ type: "approval.updated", approval: toApproval(next) });
        });
        return;
      }
      const record = store.questions.get(id);
      if (!record || record.helperLabel === null || record.helperLabel === label) return;
      const next = { ...record, helperLabel: label };
      hub.commit((emit) => {
        store.questions.update(next);
        emit({ type: "question.updated", question: toQuestion(next) });
      });
    });
  }

  /** The helper's last message, or null. */
  private lastText(runId: string): string | null {
    const items = this.deps.store.items.listForRun(runId);
    for (let i = items.length - 1; i >= 0; i--) {
      const item = items[i];
      if (item?.kind === "bot_message" && item.text.trim().length > 0) return item.text.trim();
    }
    return null;
  }
}

function nameOf(connection: Connection): string {
  return connection.displayName ?? connection.label;
}

function normalizeAnswers(answers: Record<string, string[] | string>): QuestionAnswers {
  const out: QuestionAnswers = {};
  for (const [key, value] of Object.entries(answers)) {
    out[key] = (Array.isArray(value) ? value : [value]).map((v) => v.trim()).filter(Boolean);
  }
  return out;
}

function reviewError(refusal: Refusal): CoreError {
  const code =
    refusal.code === "provider_unavailable"
      ? "engine_unavailable"
      : refusal.code === "model_unavailable" || refusal.code === "effort_unavailable"
        ? "invalid"
        : "conflict";
  return new CoreError(code, refusal.sentence);
}
