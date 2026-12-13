import type { Bot, Item } from "@kivobot/contracts";
import { Button, cn, Skeleton } from "@kivobot/ui";
import { useVirtualizer } from "@tanstack/react-virtual";
import {
  type ReactNode,
  useCallback,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
} from "react";
import { t } from "../../../copy/en";
import type { useChat } from "../../../hooks";
import { ActivityGroup } from "../activity/ActivityGroup";
import { QueuedMessage } from "../composer/QueuedMessage";
import { pickAnchor, restoreTop, type ScrollAnchor } from "../logic/anchor";
import { isAtEnd, onGrow } from "../logic/follow";
import { dayLabel } from "../logic/format";
import { anchorIndex, buildRows, type Row } from "../logic/rows";
import type { ChatRenderContext } from "../registry";
import { renderItem } from "../renderItem";
import { answerReveal, rowHolds, shouldLoadForReveal, useRevealRequest } from "../reveal";
import { EmptyChat } from "./EmptyChat";
import { ScrollToEnd } from "./ScrollToEnd";

type TRow = Row | { type: "older"; key: string };

/** What the transcript reads of a chat: `useChat`, or a group chat's hook (T41). */
export type TranscriptChat = Pick<
  ReturnType<typeof useChat>,
  "items" | "loaded" | "loading" | "hasMore" | "error" | "loadOlder" | "retry"
>;

/** For a chat that is not one bot's (a group, T41): how it is named, drawn, and revealed. */
export interface TranscriptVariant {
  /** The log's accessible name. */
  label: string;
  /** The key `revealItem` uses for this chat, such as `group:<id>`. */
  revealKey: string;
  /** Draws one item. */
  renderItem: (item: Item) => ReactNode;
  /** Shown when the chat has no rows. */
  empty: ReactNode;
}

/** Load older items when the reader is this close to the top, in px. */
const LOAD_OLDER_AT = 400;
/** Space kept above a reply when its start is pinned at the top, in px. */
const PIN_GAP = 16;
/** A dialog, the palette, or a popover that is open now. */
const OPEN_DIALOG = '[role="dialog"][data-state="open"], [role="alertdialog"][data-state="open"]';

function estimate(row: TRow | undefined): number {
  if (!row) return 80;
  switch (row.type) {
    case "older":
    case "day":
      return 40;
    case "activity":
      return 52;
    case "queued":
      return 72;
    case "item":
      return row.item.kind === "bot_message"
        ? 120
        : row.item.kind === "approval" || row.item.kind === "question" || row.item.kind === "plan"
          ? 160
          : row.item.kind === "user_message"
            ? 80
            : 44;
  }
}

/**
 * A row's rise-in. It reads `animate` once, when the row is first drawn, so the animation
 * runs to its end through later renders and never runs again.
 */
function Rise(props: { animate: boolean; children: ReactNode }) {
  const [animate] = useState(props.animate);
  return (
    <div
      className={
        animate ? "motion-safe:animate-[kv-rise_var(--duration-panel)_var(--ease)]" : undefined
      }
    >
      {props.children}
    </div>
  );
}

/**
 * The chat transcript. Virtualised, with date separators, and older items load on scroll up
 * without moving what the reader sees. It follows a reply while the reply fits; when the reply
 * grows past the view it keeps the start of that reply on screen and shows "Jump to latest".
 * It never pulls the reader to the end. Give it `key={bot.id}`, so each chat starts at its end.
 */
export function Transcript(props: {
  bot: Bot;
  chat: TranscriptChat;
  /** A group chat (T41). Left out for the bot's own chat. */
  variant?: TranscriptVariant;
  /** Goes up when the user sends: the transcript jumps to the end and follows again. */
  jumpSignal: number;
  animateAvatars: boolean;
  disabled: boolean;
  onStart: (text: string) => void;
}) {
  const { bot, chat } = props;
  const rows = useMemo(() => buildRows(chat.items), [chat.items]);
  const all = useMemo<TRow[]>(
    () => (chat.hasMore ? [{ type: "older", key: "older" }, ...rows] : rows),
    [rows, chat.hasMore],
  );
  const context = useMemo<ChatRenderContext>(() => ({ botId: bot.id, bot }), [bot]);
  const scrollRef = useRef<HTMLDivElement>(null);
  const following = useRef(true);
  const released = useRef<string | null>(null);
  const anchor = useRef<ScrollAnchor | null>(null);
  const [showJump, setShowJump] = useState(false);

  const virtualizer = useVirtualizer({
    count: all.length,
    getScrollElement: () => scrollRef.current,
    estimateSize: (i) => estimate(all[i]),
    getItemKey: (i) => all[i]?.key ?? i,
    overscan: 8,
    paddingStart: 16,
    paddingEnd: 16,
  });
  const virtualItems = virtualizer.getVirtualItems();
  const total = virtualizer.getTotalSize();

  // Rows that arrive while the chat is open fade and rise in. Older pages and rows that only
  // scroll back into view do not: `fresh` is emptied after each commit, so a row is fresh
  // for the one render it arrives in.
  const seen = useRef<Set<string> | null>(null);
  const fresh = useRef<Set<string>>(new Set());
  if (seen.current === null && chat.loaded) seen.current = new Set(all.map((r) => r.key));
  if (seen.current !== null) {
    const known = seen.current;
    const firstKnown = all.findIndex((r) => known.has(r.key));
    all.forEach((row, i) => {
      if (!known.has(row.key)) {
        known.add(row.key);
        if (i > firstKnown) fresh.current.add(row.key);
      }
    });
  }

  useEffect(() => {
    fresh.current.clear();
  });

  const types = useRef<TRow[]>(all);
  types.current = all;
  const recordAnchor = useCallback(() => {
    const el = scrollRef.current;
    if (!el) return;
    anchor.current = pickAnchor(
      virtualizer.getVirtualItems(),
      (i) => types.current[i]?.type,
      el.scrollTop,
    );
  }, [virtualizer]);

  const scrollToEnd = useCallback(() => {
    const el = scrollRef.current;
    if (!el) return;
    following.current = true;
    setShowJump(false);
    el.scrollTop = el.scrollHeight;
  }, []);

  const onScroll = () => {
    const el = scrollRef.current;
    if (!el) return;
    const end = isAtEnd(el.scrollTop, el.clientHeight, el.scrollHeight);
    following.current = end;
    setShowJump(!end);
    recordAnchor();
    if (el.scrollTop < LOAD_OLDER_AT && chat.hasMore && !chat.loading && chat.error === null) {
      void chat.loadOlder();
    }
  };

  // After each change in rows or size: keep the reader's place when older rows arrive above,
  // or follow the reply as the rules say.
  // biome-ignore lint/correctness/useExhaustiveDependencies: runs on every change in rows or size.
  useLayoutEffect(() => {
    const el = scrollRef.current;
    if (!el) return;
    const kept = anchor.current;
    if (kept && !following.current) {
      const index = all.findIndex((r) => r.key === kept.key);
      const measured = index >= 0 ? virtualizer.measurementsCache[index] : undefined;
      const top = measured ? restoreTop(kept, index, measured.start) : null;
      if (top !== null) {
        el.scrollTop = top;
        // Tell the virtualizer at once, so rows measured above this point before the scroll
        // event arrives still shift the view by their real size.
        virtualizer.scrollOffset = el.scrollTop;
        anchor.current = { ...kept, index };
        return;
      }
    }
    if (!following.current) return;
    const offset = all.length - rows.length;
    const ai = anchorIndex(rows);
    const measured = ai >= 0 ? virtualizer.measurementsCache[ai + offset] : undefined;
    const result = onGrow({
      following: true,
      scrollTop: el.scrollTop,
      clientHeight: el.clientHeight,
      scrollHeight: el.scrollHeight,
      anchorStart: measured?.start ?? null,
      anchorKey: measured ? String(measured.key) : null,
      releasedKey: released.current,
      topGap: PIN_GAP,
    });
    if (result.scrollTo !== null && Math.abs(el.scrollTop - result.scrollTo) > 1) {
      el.scrollTop = result.scrollTo;
    }
    following.current = result.following;
    setShowJump(!result.following);
    recordAnchor();
  }, [total, all]);

  // The user sent a message: show it, and follow again.
  const lastJump = useRef(props.jumpSignal);
  useEffect(() => {
    if (props.jumpSignal === lastJump.current) return;
    lastJump.current = props.jumpSignal;
    released.current = null;
    scrollToEnd();
  }, [props.jumpSignal, scrollToEnd]);

  // Another feature asked to show one item or run (reveal.ts). Load older pages until it is
  // found (see shouldLoadForReveal), then put it in the middle of the view and move focus to it.
  const reveal = useRevealRequest(props.variant?.revealKey ?? bot.id);
  const [revealed, setRevealed] = useState<string | null>(null);
  const handled = useRef<number | null>(null);
  const revealPages = useRef({ seq: -1, pages: 0 });
  useEffect(() => {
    if (!reveal || !chat.loaded || handled.current === reveal.seq) return;
    const index = all.findIndex((row) => row.type !== "older" && rowHolds(row, reveal.target));
    if (index >= 0) {
      handled.current = reveal.seq;
      const key = all[index]?.key ?? null;
      // Not following while the scroll happens, so the view is not pulled back to the end.
      following.current = false;
      if (reveal.focus) setRevealed(key);
      virtualizer.scrollToIndex(index, { align: "center" });
      // Answer, and focus, once the row is drawn at its place.
      requestAnimationFrame(() =>
        requestAnimationFrame(() => {
          const view = scrollRef.current;
          const el = view?.querySelector<HTMLElement>(`[data-index="${index}"]`);
          // The row is drawn some frames after the request, later still when older pages
          // load first. A dialog or the palette opened in that time keeps the focus.
          const over = document.querySelector(OPEN_DIALOG);
          if (reveal.focus && !(over && el && !over.contains(el))) {
            el?.focus({ preventScroll: true });
          }
          // A target that was already in view near the end leaves the chat following.
          if (view) {
            const end = isAtEnd(view.scrollTop, view.clientHeight, view.scrollHeight);
            following.current = end;
            setShowJump(!end);
          }
          recordAnchor();
          answerReveal(reveal.seq, true);
        }),
      );
      return;
    }
    if (chat.loading) return;
    if (revealPages.current.seq !== reveal.seq) revealPages.current = { seq: reveal.seq, pages: 0 };
    const more = shouldLoadForReveal({
      request: reveal,
      pagesLoaded: revealPages.current.pages,
      hasMore: chat.hasMore,
      oldestLoadedAt: chat.items[0]?.createdAt ?? null,
    });
    if (more && chat.error === null) {
      revealPages.current.pages += 1;
      void chat.loadOlder();
      return;
    }
    answerReveal(reveal.seq, false);
  }, [reveal, all, chat, virtualizer, recordAnchor]);

  const jump = () => {
    const ai = anchorIndex(rows);
    released.current = ai >= 0 ? (rows[ai]?.key ?? null) : null;
    scrollToEnd();
  };

  const renderRow = (row: TRow): ReactNode => {
    switch (row.type) {
      case "older":
        // One height in every state, so rows below do not move while a page loads.
        return (
          <div className="flex h-(--control-height-lg) items-center justify-center">
            {chat.error ? (
              <p role="alert" className="flex items-center gap-2 truncate text-small text-danger">
                {t("chat.couldNotLoad", { reason: chat.error })}
                <Button onClick={() => void chat.loadOlder()}>{t("chat.retry")}</Button>
              </p>
            ) : chat.loading ? (
              <p role="status" className="text-caption text-muted">
                {t("chat.loadingOlder")}
              </p>
            ) : (
              <Button variant="text" onClick={() => void chat.loadOlder()}>
                {t("chat.loadOlder")}
              </Button>
            )}
          </div>
        );
      case "day":
        return (
          <p className="text-center text-caption text-muted" data-testid="day-separator">
            {dayLabel(row.at, new Date(), {
              today: t("chat.today"),
              yesterday: t("chat.yesterday"),
            })}
          </p>
        );
      case "activity":
        return <ActivityGroup tools={row.tools} />;
      case "queued":
        return <QueuedMessage item={row.item} />;
      case "item":
        return props.variant ? props.variant.renderItem(row.item) : renderItem(row.item, context);
    }
  };

  const label = props.variant?.label ?? t("chat.transcriptLabel", { name: bot.name });
  if (!chat.loaded) {
    return (
      <div
        className="flex min-h-0 flex-1 flex-col overflow-hidden"
        role="log"
        aria-label={label}
        aria-busy={chat.loading}
      >
        <div className="mx-auto flex w-full max-w-(--chat-width) flex-col gap-4 px-4 py-4">
          {chat.error ? (
            <p role="alert" className="flex flex-wrap items-center gap-2 text-small text-danger">
              {t("chat.couldNotLoad", { reason: chat.error })}
              <Button onClick={() => void chat.retry()}>{t("chat.retry")}</Button>
            </p>
          ) : (
            <div data-testid="chat-loading" className="flex flex-col gap-4">
              <span className="sr-only" role="status">
                {t("chat.loading")}
              </span>
              <Skeleton className="h-10 w-2/5 self-end rounded-card" />
              <Skeleton className="h-24 w-3/4 rounded-card" />
              <Skeleton className="h-6 w-1/3 rounded-card" />
            </div>
          )}
        </div>
      </div>
    );
  }
  if (all.length === 0) {
    return (
      <div className="flex min-h-0 flex-1 flex-col overflow-y-auto" role="log" aria-label={label}>
        {props.variant ? (
          props.variant.empty
        ) : (
          <EmptyChat
            bot={bot}
            animate={props.animateAvatars}
            disabled={props.disabled}
            onStart={props.onStart}
          />
        )}
      </div>
    );
  }

  return (
    <div className="relative flex min-h-0 flex-1 flex-col">
      <div
        ref={scrollRef}
        role="log"
        aria-live="off"
        aria-label={label}
        data-testid="transcript"
        // A keyboard user scrolls the log with the arrow keys, so it is a Tab stop.
        // biome-ignore lint/a11y/noNoninteractiveTabindex: a scrolling region must take focus to be scrolled by keyboard.
        tabIndex={0}
        onScroll={onScroll}
        className="min-h-0 flex-1 overflow-y-auto [overflow-anchor:none] [scrollbar-gutter:stable] focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-accent"
      >
        <div className="relative mx-auto w-full max-w-(--chat-width)" style={{ height: total }}>
          {virtualItems.map((v) => {
            const row = all[v.index];
            if (!row) return null;
            const animate = fresh.current.has(row.key);
            // A message's action bar already leaves room under it.
            const message =
              row.type === "item" &&
              (row.item.kind === "user_message" ||
                (row.item.kind === "bot_message" && !row.item.streaming));
            const shown = row.key === revealed;
            return (
              <div
                key={v.key}
                data-index={v.index}
                data-row={row.type}
                data-revealed={shown ? "true" : undefined}
                ref={virtualizer.measureElement}
                // The row another feature asked to show can take focus (tabindex -1, no Tab stop).
                tabIndex={shown ? -1 : undefined}
                className={cn(
                  "absolute top-0 left-0 w-full px-4",
                  message ? "pb-1" : "pb-4",
                  shown &&
                    "rounded-card focus:outline-2 focus:-outline-offset-2 focus:outline-accent",
                )}
                style={{ transform: `translateY(${v.start}px)` }}
              >
                <Rise animate={animate}>{renderRow(row)}</Rise>
              </div>
            );
          })}
        </div>
      </div>
      {showJump ? <ScrollToEnd onClick={jump} /> : null}
    </div>
  );
}
