import { type AppEvent, type Bot, GROUP_LIMITS, type Group, type Item } from "@kivobot/contracts";
import { CoreError, notFound } from "../errors";
import type { Emit, EventHub } from "../events";
import { newId } from "../ids";
import type { Clock, CoreStore, GroupRecord, Logger, RunRecord, TimerId } from "../ports";
import {
  ACTIVE_STATUSES,
  type ContextProvider,
  makeItem,
  makeNote,
  type Orchestrator,
  previewOf,
  type RunGate,
} from "../runs";
import { type ChatMark, groupContextLines, saidSinceLastTurn } from "./context";
import { namedBots } from "./mentions";

// Group chats (M2, T41): several bots in one chat.
//
// - A message goes to each member it names with `@Name` (or in `mentions`), and to the lead
//   when it names none. Each named member gets its own run, with trigger `user`, on its own
//   engine session. The user's message is one item in the group.
// - Every item and card a group run makes carries the group's id, so it shows in the group
//   and stays out of the bot's own chat. A member asked with `team_ask` from a group run works
//   in the group too (see team/service.ts).
// - Before a member's turn, it gets the group's messages since its last turn (./context.ts).
// - The group's roster row: the last message as a preview, unread answers, Needs you while a
//   member's card waits, and which members are working.
// - Stop stops every run of the group. Pause holds the group's new runs. Snooze hides the
//   row until a time, and a card in the group wakes it early.

/** A group's runs that still count as working: queued, or active. */
const LIVE_STATUSES = ["queued", ...ACTIVE_STATUSES] as const;
/** setTimeout's limit is about 24 days, so a long snooze looks again after a day. */
const MAX_TIMER_MS = 24 * 60 * 60 * 1000;
/** The meta key that holds the cards whose "In the group" note was written. */
const NOTED_KEY = "groups.notedCards";
const NOTED_KEEP = 500;
/** Streaming bot messages watched, kept to this many. */
const STREAMING_KEEP = 2_000;

/** A member's mark in a group: where its last turn's context ended, and where it began. */
interface MemberMark {
  runId: string;
  from: ChatMark | null;
  mark: ChatMark | null;
}

function marksKey(groupId: string): string {
  return `groups.marks.${groupId}`;
}

/** Adds `id` to a set that keeps only its newest entries. */
function remember(set: Set<string>, id: string): void {
  set.add(id);
  if (set.size <= STREAMING_KEEP) return;
  const oldest = set.values().next().value;
  if (oldest !== undefined) set.delete(oldest);
}

export interface GroupServiceDeps {
  store: CoreStore;
  hub: EventHub;
  clock: Clock;
  orchestrator: Orchestrator;
  log: Logger;
}

export interface GroupSendInput {
  groupId: string;
  text: string;
  clientId: string;
  /** Bot ids the user pointed at with `@`. Bots outside the group are ignored. */
  mentions?: string[];
}

export class GroupService {
  private readonly unsubscribe: () => void;
  /**
   * Group bot messages still streaming. A message counts as unread once: when it is added
   * done, or when it stops streaming. Any later update to it counts nothing, even after a
   * restart, when nothing else about it is remembered.
   */
  private readonly streaming = new Set<string>();
  /** The last status sent for each group, to skip events that change nothing. */
  private readonly sent = new Map<string, string>();
  private readonly wakeTimers = new Map<string, TimerId>();

  constructor(private readonly deps: GroupServiceDeps) {
    this.unsubscribe = deps.hub.subscribe({ event: (_seq, event) => this.onEvent(event) });
    // Messages a restart cut off mid-stream: recovery ends them, and that counts each once.
    for (const item of deps.store.items.listStreaming()) {
      if (item.kind === "bot_message" && item.groupId) remember(this.streaming, item.id);
    }
  }

  // ---- reading ----

  list(): Group[] {
    return this.deps.store.groups.list().map((g) => this.toGroup(g));
  }

  get(id: string): Group {
    return this.toGroup(this.record(id));
  }

  // ---- create, change, delete ----

  create(input: { name: string; memberIds: string[]; leadId?: string | undefined }): Group {
    const { store, hub, clock } = this.deps;
    const memberIds = this.checkMembers(input.memberIds);
    const leadId = input.leadId ?? memberIds[0] ?? null;
    if (leadId === null || !memberIds.includes(leadId)) {
      throw new CoreError("invalid", "The lead must be one of the group's bots.");
    }
    const now = clock.now();
    const record: GroupRecord = {
      id: newId(now),
      name: input.name.trim(),
      memberIds,
      leadId,
      snoozedUntil: null,
      paused: false,
      preview: "",
      unread: 0,
      knownMembers: this.withKnown({}, memberIds),
      createdAt: iso(now),
      updatedAt: iso(now),
      lastActivityAt: iso(now),
    };
    const group = hub.commit((emit) => {
      store.groups.insert(record);
      return this.emitGroup(emit, record, true);
    });
    store.auditLog.append({
      at: iso(now),
      action: "group.created",
      botId: null,
      detail: { groupId: record.id, members: memberIds.length },
    });
    return group;
  }

  update(input: {
    id: string;
    name?: string | undefined;
    memberIds?: string[] | undefined;
    leadId?: string | undefined;
    snoozedUntil?: string | null | undefined;
    paused?: boolean | undefined;
  }): Group {
    const { store, hub, clock, orchestrator } = this.deps;
    const current = this.record(input.id);
    const now = clock.now();
    const memberIds =
      input.memberIds === undefined ? current.memberIds : this.checkMembers(input.memberIds);
    let leadId = input.leadId ?? current.leadId;
    if (input.leadId !== undefined && !memberIds.includes(input.leadId)) {
      throw new CoreError("invalid", "The lead must be one of the group's bots.");
    }
    // A lead who left hands the lead to the first bot.
    if (leadId === null || !memberIds.includes(leadId)) leadId = memberIds[0] ?? null;
    let snoozedUntil = current.snoozedUntil;
    if (input.snoozedUntil !== undefined) {
      if (input.snoozedUntil !== null && Date.parse(input.snoozedUntil) <= now) {
        throw new CoreError("invalid", "Pick a time in the future.");
      }
      snoozedUntil = input.snoozedUntil;
    }
    const woke = current.snoozedUntil !== null && snoozedUntil === null;
    const next: GroupRecord = {
      ...current,
      name: input.name === undefined ? current.name : input.name.trim(),
      memberIds,
      leadId,
      snoozedUntil,
      paused: input.paused ?? current.paused,
      knownMembers: this.withKnown(current.knownMembers, memberIds),
      updatedAt: iso(now),
      // A woken group moves back to the top of the roster, as a bot does.
      lastActivityAt: woke ? iso(now) : current.lastActivityAt,
    };
    const group = hub.commit((emit) => {
      store.groups.update(next);
      return this.emitGroup(emit, next, true);
    });
    this.armWake(next);
    // A removed member's queued and active runs in the group stop.
    const removed = current.memberIds.filter((id) => !memberIds.includes(id));
    if (removed.length > 0) this.stopMembers(next.id, removed);
    if (current.paused && !next.paused) orchestrator.pump();
    return group;
  }

  /**
   * Stops the group's runs and deletes the group with its messages. The bots and their own
   * chats stay. Items a stopping run still writes are deleted once its runs have ended.
   */
  async delete(id: string): Promise<void> {
    const { store, hub, orchestrator, clock } = this.deps;
    const group = this.record(id);
    const runs = this.liveRuns(id);
    orchestrator.stopGroup(id);
    this.clearWake(id);
    hub.commit((emit) => {
      store.items.deleteForGroup(id);
      store.groups.delete(id);
      store.meta.delete(marksKey(id));
      emit({ type: "group.deleted", groupId: id });
    });
    this.sent.delete(id);
    store.auditLog.append({
      at: iso(clock.now()),
      action: "group.deleted",
      botId: null,
      detail: { groupId: group.id },
    });
    await Promise.all(runs.map((r) => orchestrator.whenEnded(r.id)));
    store.items.deleteForGroup(id);
  }

  // ---- messages ----

  /**
   * The user's message to the group: one item, and one run per member it goes to. Sending
   * the same `clientId` again returns the first message and starts nothing.
   */
  send(input: GroupSendInput): { item: Item; run: RunRecord } {
    const { store, hub, orchestrator, clock } = this.deps;
    const group = this.record(input.groupId);
    const members = this.members(group);
    for (const bot of members) {
      const existing = store.runs.findByClientId(bot.id, input.clientId);
      if (existing?.groupId === group.id && existing.triggerRef) {
        const item = store.items.get(existing.triggerRef);
        if (item) return { item, run: existing };
      }
    }
    if (members.length < GROUP_LIMITS.minMembers) {
      throw new CoreError(
        "invalid",
        `${group.name} needs at least ${GROUP_LIMITS.minMembers} bots. Add a bot to the group first.`,
      );
    }
    const recipients = recipientsOf(group, members, input.text, input.mentions ?? []);
    const first = recipients[0] as Bot;
    const now = clock.now();
    const item = makeItem(
      "user_message",
      { botId: first.id, runId: null, sessionId: null, groupId: group.id },
      { text: input.text, queued: false },
      orchestrator.itemTime(first.id),
    );
    hub.commit((emit) => {
      store.items.insert(item);
      emit({ type: "item.added", item });
      const next = {
        ...this.record(group.id),
        preview: `You: ${previewOf(input.text)}`,
        lastActivityAt: iso(now),
        updatedAt: iso(now),
      };
      store.groups.update(next);
      this.emitGroup(emit, next, true);
    });
    const runs = recipients.map((bot) => {
      // A member that waits on a card in this group gives way, as in its own chat.
      const way = orchestrator.groupMessage(bot.id, group.id);
      const run = orchestrator.startRun({
        botId: bot.id,
        trigger: "user",
        request: input.text,
        triggerRef: item.id,
        groupId: group.id,
        clientId: input.clientId,
        priority: way.priority,
      });
      way.queued();
      return run;
    });
    const firstRun = runs[0] as RunRecord;
    const linked: Item = { ...item, runId: firstRun.id };
    hub.commit((emit) => {
      store.items.update(linked);
      emit({ type: "item.updated", item: linked });
    });
    return { item: linked, run: store.runs.get(firstRun.id) ?? firstRun };
  }

  /** Stops every member's run in the group. Returns how many runs were stopped. */
  stop(groupId: string): number {
    this.record(groupId);
    return this.deps.orchestrator.stopGroup(groupId);
  }

  /** `groups.markRead`. `read: false` marks the group unread. */
  markRead(groupId: string, read: boolean): void {
    const { store, hub, clock } = this.deps;
    const group = this.record(groupId);
    const unread = read ? 0 : Math.max(1, group.unread);
    if (unread === group.unread) return;
    const next = { ...group, unread, updatedAt: iso(clock.now()) };
    hub.commit((emit) => {
      store.groups.update(next);
      this.emitGroup(emit, next, true);
    });
  }

  /** One page of the group chat, oldest first. A helper's items stay out, except cards. */
  history(query: { groupId: string; before?: string | undefined; limit: number }): {
    items: Item[];
    hasMore: boolean;
  } {
    this.record(query.groupId);
    return this.deps.store.items.groupHistory(query.groupId, {
      limit: query.limit,
      mainChatOnly: true,
      ...(query.before === undefined ? {} : { before: query.before }),
    });
  }

  // ---- for the orchestrator ----

  /**
   * A group run gets who is in the group and what was said since the member's last turn:
   * after the newest group item its last turn was given. That mark is kept on disk per group
   * and member. A retried run reads from the same mark again.
   */
  readonly contextProvider: ContextProvider = (run, bot) => {
    const groupId = run.groupId ?? null;
    if (groupId === null || run.parentRunId !== null) return null;
    const { store } = this.deps;
    const group = store.groups.get(groupId);
    if (!group) return null;
    const marks = this.marks(groupId);
    const entry = marks[bot.id];
    const from = entry ? (entry.runId === run.id ? entry.from : entry.mark) : null;
    const said = saidSinceLastTurn(store, group, run, bot.id, from);
    marks[bot.id] = { runId: run.id, from, mark: said.newest ?? from };
    store.meta.set(marksKey(groupId), JSON.stringify(marks));
    return { lines: groupContextLines(store, group, bot.id, said) };
  };

  /** Each member's mark in a group: the newest item its last turn was given. */
  private marks(groupId: string): Record<string, MemberMark> {
    try {
      const raw = this.deps.store.meta.get(marksKey(groupId));
      const value = raw ? (JSON.parse(raw) as unknown) : {};
      return value && typeof value === "object" ? (value as Record<string, MemberMark>) : {};
    } catch {
      return {};
    }
  }

  /** A paused group's new runs wait until it is resumed. */
  readonly pausedGate: RunGate = {
    name: "group-paused",
    check: (run) => {
      const groupId = run.groupId ?? null;
      if (groupId === null || run.parentRunId !== null) return null;
      return this.deps.store.groups.get(groupId)?.paused
        ? { reason: "This group is paused.", thisRunOnly: true }
        : null;
    },
  };

  // ---- start and stop ----

  /** After a restart: wakes groups whose snooze ended while KivoBot was off, arms the rest. */
  start(): void {
    for (const group of this.deps.store.groups.list()) {
      if (group.snoozedUntil === null) continue;
      if (Date.parse(group.snoozedUntil) <= this.deps.clock.now()) this.wake(group.id);
      else this.armWake(group);
    }
  }

  /** Stops listening and clears the wake timers. */
  close(): void {
    this.unsubscribe();
    for (const id of [...this.wakeTimers.keys()]) this.clearWake(id);
  }

  // ---- events ----

  private onEvent(event: AppEvent): void {
    try {
      switch (event.type) {
        case "run.updated":
          if (event.run.groupId) this.refresh(event.run.groupId);
          return;
        case "item.added":
        case "item.updated":
          if (event.item.groupId) this.onItem(event.item, event.type === "item.added");
          return;
        case "approval.updated":
          if (event.approval.groupId) {
            const { approval } = event;
            this.onCard(approval.id, approval.groupId ?? "", approval.botId, approval.status);
          }
          return;
        case "question.updated":
          if (event.question.groupId) {
            const { question } = event;
            this.onCard(question.id, question.groupId ?? "", question.botId, question.status);
          }
          return;
        case "bot.deleted":
          this.onBotDeleted(event.botId);
          return;
        case "bot.updated":
          this.onBotUpdated(event.bot);
          return;
        default:
          return;
      }
    } catch (error) {
      this.deps.log.warn("groups.event_failed", {
        type: event.type,
        message: error instanceof Error ? error.message : String(error),
      });
    }
  }

  /**
   * A finished bot message sets the group's preview and adds one unread. A spending-limit
   * card changes whether the group needs the user.
   */
  private onItem(item: Item, added: boolean): void {
    const { store, hub, clock } = this.deps;
    if (item.kind === "limit_reached" && item.groupId) {
      this.refresh(item.groupId);
      return;
    }
    if (item.kind !== "bot_message" || item.fromHelper) return;
    if (item.streaming) {
      remember(this.streaming, item.id);
      return;
    }
    const finished = this.streaming.delete(item.id) || added;
    if (!finished || item.text.trim().length === 0) return;
    const group = item.groupId ? store.groups.get(item.groupId) : null;
    if (!group) return;
    const name = store.bots.get(item.botId)?.name ?? "A bot";
    const now = clock.now();
    const next: GroupRecord = {
      ...group,
      preview: `${name}: ${previewOf(item.text)}`,
      unread: group.unread + 1,
      lastActivityAt: iso(now),
      updatedAt: iso(now),
    };
    hub.commit((emit) => {
      store.groups.update(next);
      this.emitGroup(emit, next, true);
    });
  }

  /**
   * A member's card in the group: the group needs the user, a snoozed group wakes, and the
   * member's own chat gets a note that links to the group.
   */
  private onCard(cardId: string, groupId: string, botId: string, status: string): void {
    const { store, hub, orchestrator } = this.deps;
    const group = store.groups.get(groupId);
    if (!group) return;
    if (status === "pending") {
      if (group.snoozedUntil !== null) this.wake(groupId);
      if (!this.noted().includes(cardId) && store.bots.get(botId)) {
        this.markNoted(cardId);
        hub.commit((emit) => {
          const note = makeNote(
            "group_card",
            `In the group ${group.name}: this needs you there.`,
            { botId, runId: null, sessionId: null },
            orchestrator.itemTime(botId),
            groupId,
          );
          store.items.insert(note);
          emit({ type: "item.added", item: note });
        });
      }
    }
    this.refresh(groupId);
  }

  /** A member's new name or avatar is kept, for its messages after it leaves. */
  private onBotUpdated(bot: Bot): void {
    const { store, hub } = this.deps;
    for (const group of store.groups.list()) {
      const known = group.knownMembers[bot.id];
      if (!known) continue;
      if (
        known.name === bot.name &&
        known.avatar.shape === bot.avatar.shape &&
        known.avatar.color === bot.avatar.color
      ) {
        continue;
      }
      const next: GroupRecord = {
        ...group,
        knownMembers: { ...group.knownMembers, [bot.id]: { name: bot.name, avatar: bot.avatar } },
      };
      hub.commit((emit) => {
        store.groups.update(next);
        this.emitGroup(emit, next, false);
      });
    }
  }

  /** The members' names and avatars now, added to the ones the group knew. */
  private withKnown(
    known: GroupRecord["knownMembers"],
    memberIds: readonly string[],
  ): GroupRecord["knownMembers"] {
    const out = { ...known };
    for (const id of memberIds) {
      const bot = this.deps.store.bots.get(id);
      if (bot) out[id] = { name: bot.name, avatar: bot.avatar };
    }
    return out;
  }

  /** Cards that already have their "In the group" note, kept across restarts. */
  private noted(): string[] {
    try {
      const raw = this.deps.store.meta.get(NOTED_KEY);
      const list = raw ? (JSON.parse(raw) as unknown) : [];
      return Array.isArray(list) ? list.filter((x): x is string => typeof x === "string") : [];
    } catch {
      return [];
    }
  }

  private markNoted(cardId: string): void {
    const list = [...this.noted(), cardId].slice(-NOTED_KEEP);
    this.deps.store.meta.set(NOTED_KEY, JSON.stringify(list));
  }

  /** A deleted bot leaves every group it was in. A lead who leaves passes the lead on. */
  private onBotDeleted(botId: string): void {
    const { store, hub, clock } = this.deps;
    for (const group of store.groups.list()) {
      if (!group.memberIds.includes(botId)) continue;
      const memberIds = group.memberIds.filter((id) => id !== botId);
      const next: GroupRecord = {
        ...group,
        memberIds,
        leadId: group.leadId === botId ? (memberIds[0] ?? null) : group.leadId,
        updatedAt: iso(clock.now()),
      };
      hub.commit((emit) => {
        store.groups.update(next);
        this.emitGroup(emit, next, true);
      });
    }
  }

  /** Sends the group again when its status changed. */
  private refresh(groupId: string): void {
    const group = this.deps.store.groups.get(groupId);
    if (!group) return;
    this.deps.hub.commit((emit) => this.emitGroup(emit, group, false));
  }

  /** Emits `group.updated` unless nothing changed since the last one (`force` sends anyway). */
  private emitGroup(emit: Emit, record: GroupRecord, force: boolean): Group {
    const group = this.toGroup(record);
    const key = JSON.stringify(group);
    if (force || this.sent.get(group.id) !== key) {
      this.sent.set(group.id, key);
      emit({ type: "group.updated", group });
    }
    return group;
  }

  // ---- snooze ----

  private wake(groupId: string): void {
    const { store, hub, clock } = this.deps;
    this.clearWake(groupId);
    const group = store.groups.get(groupId);
    if (!group || group.snoozedUntil === null) return;
    const now = clock.now();
    const next = { ...group, snoozedUntil: null, lastActivityAt: iso(now), updatedAt: iso(now) };
    hub.commit((emit) => {
      store.groups.update(next);
      this.emitGroup(emit, next, true);
    });
  }

  private armWake(group: GroupRecord): void {
    this.clearWake(group.id);
    if (group.snoozedUntil === null) return;
    const wait = Math.max(0, Date.parse(group.snoozedUntil) - this.deps.clock.now());
    const timer = this.deps.clock.setTimeout(
      () => {
        this.wakeTimers.delete(group.id);
        const current = this.deps.store.groups.get(group.id);
        if (!current?.snoozedUntil) return;
        if (Date.parse(current.snoozedUntil) <= this.deps.clock.now()) this.wake(group.id);
        else this.armWake(current);
      },
      Math.min(wait, MAX_TIMER_MS),
    );
    this.wakeTimers.set(group.id, timer);
  }

  private clearWake(groupId: string): void {
    const timer = this.wakeTimers.get(groupId);
    if (timer !== undefined) this.deps.clock.clearTimeout(timer);
    this.wakeTimers.delete(groupId);
  }

  // ---- helpers ----

  private record(id: string): GroupRecord {
    const group = this.deps.store.groups.get(id);
    if (!group) throw notFound("That group");
    return group;
  }

  /** The member bots that still exist, in the group's order. */
  private members(group: GroupRecord): Bot[] {
    return group.memberIds
      .map((id) => this.deps.store.bots.get(id))
      .filter((b): b is Bot => b !== null);
  }

  private checkMembers(ids: readonly string[]): string[] {
    const unique = [...new Set(ids)];
    if (unique.length < GROUP_LIMITS.minMembers || unique.length > GROUP_LIMITS.maxMembers) {
      throw new CoreError(
        "invalid",
        `A group has ${GROUP_LIMITS.minMembers} to ${GROUP_LIMITS.maxMembers} bots.`,
      );
    }
    for (const id of unique) {
      if (!this.deps.store.bots.get(id)) throw notFound("One of the bots");
    }
    return unique;
  }

  private liveRuns(groupId: string): RunRecord[] {
    return this.deps.store.runs
      .listByStatus(LIVE_STATUSES)
      .filter((r) => r.parentRunId === null && r.groupId === groupId);
  }

  private stopMembers(groupId: string, botIds: string[]): void {
    for (const run of this.liveRuns(groupId)) {
      if (botIds.includes(run.botId)) this.deps.orchestrator.stopRun(run.id);
    }
  }

  private toGroup(record: GroupRecord): Group {
    const { store } = this.deps;
    const runs = this.liveRuns(record.id);
    const live = new Set(runs.map((r) => r.botId));
    const waiting =
      store.approvals.listByStatus(["pending"]).some((a) => a.groupId === record.id) ||
      store.questions.listByStatus(["pending"]).some((q) => q.groupId === record.id) ||
      // A run held by a spending limit has a card in the group (T39).
      runs.some(
        (r) =>
          r.status === "queued" &&
          store.items
            .listForRun(r.id)
            .some((i) => i.kind === "limit_reached" && i.status === "pending"),
      );
    return {
      id: record.id,
      name: record.name,
      memberIds: record.memberIds,
      leadId: record.leadId,
      snoozedUntil: record.snoozedUntil,
      paused: record.paused,
      status: {
        preview: record.preview,
        unread: record.unread,
        needsYou: waiting,
        activeBotIds: record.memberIds.filter((id) => live.has(id)),
      },
      formerMembers: Object.entries(record.knownMembers)
        .filter(([id]) => !record.memberIds.includes(id))
        .map(([id, known]) => ({ id, name: known.name, avatar: known.avatar })),
      createdAt: record.createdAt,
      updatedAt: record.updatedAt,
      lastActivityAt: record.lastActivityAt,
    };
  }
}

/**
 * Who a group message goes to: the members it names (./mentions.ts), in the order named, or
 * else the lead. `mentions` adds members the box marked with a chip.
 */
export function recipientsOf(
  group: Pick<GroupRecord, "leadId">,
  members: readonly Bot[],
  text: string,
  mentions: readonly string[],
): Bot[] {
  const found = namedBots(text, members);
  for (const bot of members) {
    if (mentions.includes(bot.id) && !found.some((f) => f.bot.id === bot.id)) {
      found.push({ bot, at: Number.MAX_SAFE_INTEGER });
    }
  }
  if (found.length > 0) return found.map((f) => f.bot);
  const lead = members.find((b) => b.id === group.leadId) ?? members[0];
  return lead ? [lead] : [];
}

function iso(ms: number): string {
  return new Date(ms).toISOString();
}
