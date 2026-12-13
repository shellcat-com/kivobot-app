import type { AppEvent, HandoffInclude, Item, Run } from "@kivobot/contracts";
import { CoreError, notFound } from "../errors";
import type { EventHub } from "../events";
import { groupHandoffPart } from "../groups/transcript";
import type { Clock, CoreStore, Logger, RunRecord } from "../ports";
import { makeNote, type Orchestrator } from "../runs";
import { HANDOFF_GRANT_MS, type ShareService } from "../shares";
import { firstLines, HANDOFF_PART_CHARS, handoffPart } from "./transcript";

// Hand-off (master plan 4.18): the user gives a piece of work from one bot to another. The
// target gets a run with trigger `handoff` whose request holds the note, the sender, and the
// included part. The target may read the source's chat for a while (a share grant). Both
// chats get a note: `handoff_out` in the source, kept current with the target's run, and
// `handoff_in` in the target.
//
// Only the user starts a hand-off. No bot tool calls this. A bot that wants help uses
// `team_ask` (4.9).
//
// The notes link the two chats: `handoff_out.ref` is the target bot's id, `handoff_in.ref` the
// source bot's id. The target's run has the `handoff_out` note's id as its `triggerRef`.

/** The most characters a hand-off's whole request holds: header, note, and included part. */
export const HANDOFF_REQUEST_CHARS = HANDOFF_PART_CHARS;
/** The note's first line is the run's title. It is cut to this many characters. */
const TITLE_CHARS = 120;
/** With less room than this left after the note, the included part is left out. */
const MIN_PART_CHARS = 200;
const NOTE_CUT = "\n[The rest of the note is left out.]";
const PART_LEFT_OUT = "[Left out: the note took the room.]";

const INCLUDED: Record<HandoffInclude, string> = {
  last_answer: "the last answer",
  last_task: "the last task",
  all: "the whole chat",
};

export interface HandoffServiceDeps {
  store: CoreStore;
  hub: EventHub;
  clock: Clock;
  orchestrator: Orchestrator;
  shares: ShareService;
  log: Logger;
}

export interface HandOffInput {
  fromBotId: string;
  toBotId: string;
  note?: string | undefined;
  include: HandoffInclude;
  /**
   * M2, T41. Hand off from this group chat: the included part comes from the group and the
   * source note goes in the group. `fromBotId` is the group's member it is handed from.
   */
  fromGroupId?: string | undefined;
}

/** Where a hand-off comes from, as the target's request names it. */
interface Source {
  /** "Kivo" or "the group Launch team". */
  name: string;
  /** "Kivo's chat" or "the group Launch team". */
  chat: string;
  /** The target may read the source with chat_read for a while: a bot's chat only. */
  canRead: boolean;
}

export class HandoffService {
  private readonly unsubscribe: () => void;

  constructor(private readonly deps: HandoffServiceDeps) {
    this.unsubscribe = deps.hub.subscribe({ event: (_seq, event) => this.onEvent(event) });
  }

  /** Queues the target's `handoff` run and returns it. */
  handOff(input: HandOffInput): RunRecord {
    const { store, hub, clock, orchestrator, shares } = this.deps;
    const from = store.bots.get(input.fromBotId);
    if (!from) throw notFound("The bot to hand off from");
    const to = store.bots.get(input.toBotId);
    if (!to) throw notFound("The bot to hand off to");
    const group = input.fromGroupId ? store.groups.get(input.fromGroupId) : null;
    if (input.fromGroupId && !group) throw notFound("The group to hand off from");
    if (to.id === from.id && !group)
      throw new CoreError("invalid", "Pick another bot to hand off to.");
    const note = input.note?.trim() ?? "";
    const source: Source = group
      ? { name: `the group ${group.name}`, chat: `the group ${group.name}`, canRead: false }
      : { name: from.name, chat: `${from.name}'s chat`, canRead: true };

    const now = clock.now();
    // A bot's chat may be read for a while. A group chat is not shared this way.
    if (!group) shares.grant(to.id, from.id, "handoff", now + HANDOFF_GRANT_MS);

    const out = hub.commit((emit) => {
      const item = makeNote(
        "handoff_out",
        outText(to.name, note, "Waiting to start."),
        { botId: from.id, runId: null, sessionId: null, groupId: group?.id ?? null },
        orchestrator.itemTime(from.id),
        to.id,
      );
      store.items.insert(item);
      emit({ type: "item.added", item });
      const incoming = makeNote(
        "handoff_in",
        headerOf(`Handed over from ${source.name}.`, note),
        { botId: to.id, runId: null, sessionId: null },
        orchestrator.itemTime(to.id),
        from.id,
      );
      store.items.insert(incoming);
      emit({ type: "item.added", item: incoming });
      return item;
    });

    const run = orchestrator.startRun({
      botId: to.id,
      trigger: "handoff",
      request: requestText(source, note, input.include, (max) =>
        group
          ? groupHandoffPart(store, group, input.include, max)
          : handoffPart(store, from, input.include, max),
      ),
      triggerRef: out.id,
    });
    store.auditLog.append({
      at: new Date(now).toISOString(),
      action: "handoff.sent",
      botId: from.id,
      detail: {
        toBotId: to.id,
        runId: run.id,
        include: input.include,
        ...(group ? { groupId: group.id } : {}),
      },
    });
    // The run may already have started: the note shows where it is now.
    this.sync(run);
    return store.runs.get(run.id) ?? run;
  }

  /** After a restart: brings each recent hand-off note up to date with its run. */
  start(): void {
    for (const run of this.deps.store.runs.listRecent({ limit: 500 })) {
      if (run.trigger === "handoff") this.sync(run);
    }
  }

  stop(): void {
    this.unsubscribe();
  }

  private onEvent(event: AppEvent): void {
    if (event.type === "run.updated" && event.run.trigger === "handoff") this.sync(event.run);
  }

  /** Writes the state of the target's run into the source's `handoff_out` note. */
  private sync(run: Run): void {
    const { store, hub } = this.deps;
    if (!run.triggerRef) return;
    const item = store.items.get(run.triggerRef);
    if (item?.kind !== "note" || item.note !== "handoff_out") return;
    // The header is the first line and the quoted note, which never change. The state lines
    // after it never start with "> ".
    const lines = item.text.split("\n");
    let headerLines = 1;
    while (headerLines < lines.length && lines[headerLines]?.startsWith("> ")) headerLines++;
    const text = `${lines.slice(0, headerLines).join("\n")}\n${stateText(store, run)}`;
    if (text === item.text) return;
    const next: Item = { ...item, text, updatedAt: new Date(this.deps.clock.now()).toISOString() };
    hub.commit((emit) => {
      store.items.update(next);
      emit({ type: "item.updated", item: next });
    });
  }
}

/**
 * The request the target's engine gets, at most `HANDOFF_REQUEST_CHARS` long. Its first line
 * is the run's title on the board. The header and the note come first: a note that is too
 * long alone is cut. `partOf` gives the included part in the room that is left.
 */
function requestText(
  from: Source,
  note: string,
  include: HandoffInclude,
  partOf: (max: number) => string,
): string {
  const first =
    note
      .split("\n")
      .find((l) => l.trim())
      ?.trim() ?? "";
  const title = first.length > TITLE_CHARS ? `${first.slice(0, TITLE_CHARS - 1)}…` : first;
  const build = (noteText: string, part: string): string => {
    const lines = [`Handed over from ${from.name}${note ? `: ${title}` : ""}`, ""];
    lines.push(`The user handed this work to you from ${from.chat}.`);
    if (note) lines.push("", "The user's note:", noteText);
    lines.push("", `From ${from.chat} (${INCLUDED[include]}):`, part);
    if (from.canRead) {
      lines.push(
        "",
        `You can read more of ${from.chat} with chat_read (bot "${from.name}") for the next 24 hours.`,
      );
    }
    return lines.join("\n");
  };
  const nothing = `${from.chat} has nothing to include yet.`;
  // Everything but the note and the part, and room for the shortest thing the part can be.
  const frame = build("", "").length;
  const reserve = Math.max(nothing.length, PART_LEFT_OUT.length);
  const noteRoom = Math.max(NOTE_CUT.length, HANDOFF_REQUEST_CHARS - frame - reserve);
  const kept =
    note.length > noteRoom ? `${note.slice(0, noteRoom - NOTE_CUT.length)}${NOTE_CUT}` : note;
  const room = HANDOFF_REQUEST_CHARS - frame - kept.length;
  const part = room >= MIN_PART_CHARS ? partOf(Math.min(room, HANDOFF_PART_CHARS)) : PART_LEFT_OUT;
  return build(kept, part.length > 0 ? part : nothing);
}

/** A first line, and the note quoted under it. */
function headerOf(first: string, note: string): string {
  if (!note) return first;
  const quoted = note.split("\n").map((l) => `> ${l}`);
  return [first, ...quoted].join("\n");
}

function outText(target: string, note: string, state: string): string {
  return `${headerOf(`Handed to ${target}.`, note)}\n${state}`;
}

function stateText(store: CoreStore, run: Run): string {
  switch (run.status) {
    case "queued":
      return "Waiting to start.";
    case "starting":
    case "running":
      return "Working on it.";
    case "waiting_approval":
    case "waiting_user":
      return "Needs you.";
    case "completed": {
      const answer = lastAnswer(store, run.id);
      return answer ? `Done.\n\n${firstLines(answer)}` : "Done.";
    }
    case "failed":
      return run.error ? `Failed: ${run.error.message}` : "Failed.";
    case "cancelled":
      return "Stopped.";
    case "interrupted":
      return "Cut off when KivoBot restarted.";
    case "expired":
      return "It needed you, and the card timed out.";
  }
}

function lastAnswer(store: CoreStore, runId: string): string | null {
  const items = store.items.listForRun(runId);
  for (let i = items.length - 1; i >= 0; i--) {
    const item = items[i];
    if (item?.kind === "bot_message" && item.text.trim().length > 0) return item.text.trim();
  }
  return null;
}
