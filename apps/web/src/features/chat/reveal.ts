import { useEffect } from "react";
import { create } from "zustand";
import type { Row } from "./logic/rows";

// Bringing one item, or the start of one run, into view in a bot's chat. Other features call
// `revealItem` or `revealRun`: the Activity tab's "Show in chat", the team board, and the
// verdict block's "Show the answer". The chat must be open for that bot (the caller opens it,
// for example with the shell's openBot). The transcript loads older pages until it finds the
// target (five pages at most), scrolls it to the middle of the view, and moves focus to it,
// since the user asked.

export type RevealTarget = { kind: "item"; id: string } | { kind: "run"; id: string };

export interface RevealOptions {
  /** Move focus to the shown row. Off when the caller focuses something inside it. */
  focus?: boolean;
  /**
   * The target's time, when the caller knows it (search and History, T38). The transcript
   * then loads older pages until it reaches that time, up to REVEAL_DEEP_MAX_PAGES.
   */
  at?: string;
}

export interface RevealRequest {
  botId: string;
  target: RevealTarget;
  focus: boolean;
  at: string | null;
  seq: number;
}

/** A request that the open transcript does not answer in this time counts as not found. */
const GIVE_UP_MS = 10_000;
/** The same, for a request with a time, which may load many pages. */
const DEEP_GIVE_UP_MS = 30_000;
/**
 * How long a request waits for the bot's transcript to be on the page. The caller opens the
 * chat just before it asks, so the transcript is drawn within a moment or not at all. A
 * request must not wait for a chat the user opens by hand some seconds later.
 */
export const MOUNT_WAIT_MS = 250;
/** The transcript loads at most this many older pages to find a target. */
export const REVEAL_MAX_PAGES = 5;
/** With the target's time known: at most this many (100 items a page). */
export const REVEAL_DEEP_MAX_PAGES = 60;

const useRevealStore = create<{ request: RevealRequest | null }>()(() => ({ request: null }));

// How many transcripts are on the page for each bot.
const mounted = new Map<string, number>();

/** A bot's transcript is on the page. Returns the call for when it leaves. */
export function transcriptMounted(botId: string): () => void {
  mounted.set(botId, (mounted.get(botId) ?? 0) + 1);
  return () => {
    const left = (mounted.get(botId) ?? 1) - 1;
    if (left > 0) mounted.set(botId, left);
    else mounted.delete(botId);
  };
}

let seq = 0;
type Timer = ReturnType<typeof setTimeout>;
const waiting = new Map<
  number,
  { resolve: (found: boolean) => void; timer: Timer; mountTimer: Timer }
>();

function settle(id: number, found: boolean) {
  const entry = waiting.get(id);
  if (!entry) return;
  waiting.delete(id);
  clearTimeout(entry.timer);
  clearTimeout(entry.mountTimer);
  entry.resolve(found);
  const current = useRevealStore.getState().request;
  if (current?.seq === id) useRevealStore.setState({ request: null });
}

function ask(botId: string, target: RevealTarget, options: RevealOptions): Promise<boolean> {
  // A newer request replaces an older one that has not been answered.
  const before = useRevealStore.getState().request;
  if (before) settle(before.seq, false);
  seq += 1;
  const id = seq;
  return new Promise<boolean>((resolve) => {
    const timer = setTimeout(
      () => settle(id, false),
      options.at === undefined ? GIVE_UP_MS : DEEP_GIVE_UP_MS,
    );
    // Not found, if the chat is not open once the caller's own "open" has been drawn.
    const mountTimer = setTimeout(() => {
      if (!mounted.has(botId)) settle(id, false);
    }, MOUNT_WAIT_MS);
    waiting.set(id, { resolve, timer, mountTimer });
    useRevealStore.setState({
      request: { botId, target, focus: options.focus ?? true, at: options.at ?? null, seq: id },
    });
  });
}

/**
 * Brings one item into view in the bot's open chat. Resolves true once it is drawn, and
 * false when it is not in this chat.
 */
export function revealItem(
  botId: string,
  itemId: string,
  options: RevealOptions = {},
): Promise<boolean> {
  return ask(botId, { kind: "item", id: itemId }, options);
}

/** Brings the first item of a run into view in the bot's open chat. */
export function revealRun(
  botId: string,
  runId: string,
  options: RevealOptions = {},
): Promise<boolean> {
  return ask(botId, { kind: "run", id: runId }, options);
}

/** The transcript of `botId` reads its pending request here, and counts as open meanwhile. */
export function useRevealRequest(botId: string): RevealRequest | null {
  useEffect(() => transcriptMounted(botId), [botId]);
  return useRevealStore((s) => (s.request?.botId === botId ? s.request : null));
}

/** The transcript answers a request: found and shown, or not in this chat. */
export function answerReveal(id: number, found: boolean): void {
  settle(id, found);
}

/**
 * Whether the transcript should load one more older page for a request it has not found:
 * while there are older pages, within the page limit, and, when the target's time is known,
 * until the oldest loaded item is older than the target.
 */
export function shouldLoadForReveal(input: {
  request: Pick<RevealRequest, "at">;
  pagesLoaded: number;
  hasMore: boolean;
  oldestLoadedAt: string | null;
}): boolean {
  const { request, pagesLoaded, hasMore, oldestLoadedAt } = input;
  if (!hasMore) return false;
  if (request.at === null) return pagesLoaded < REVEAL_MAX_PAGES;
  if (oldestLoadedAt !== null && Date.parse(oldestLoadedAt) < Date.parse(request.at)) return false;
  return pagesLoaded < REVEAL_DEEP_MAX_PAGES;
}

/** True when this transcript row holds the target. */
export function rowHolds(row: Row | { type: "older" }, target: RevealTarget): boolean {
  const items =
    row.type === "item" || row.type === "queued"
      ? [row.item]
      : row.type === "activity"
        ? row.tools
        : [];
  return items.some((item) => (target.kind === "item" ? item.id : item.runId) === target.id);
}

/** The request waiting for an answer, if any. For tests. */
export function pendingReveal(): RevealRequest | null {
  return useRevealStore.getState().request;
}
