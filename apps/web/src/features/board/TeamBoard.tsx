import type { BoardColumn as Column } from "@kivobot/contracts";
import { BotAvatar, Button, cn, IconButton, Skeleton, Tabs, Tooltip } from "@kivobot/ui";
import { Pause, X } from "lucide-react";
import { type ReactNode, useEffect, useLayoutEffect, useRef, useState } from "react";
import { t } from "../../copy/en";
import { useAppStore } from "../../hooks";
import { shortcutText } from "../shell/keys";
import { shell } from "../shell/store";
import { BoardColumn } from "./BoardColumn";
import { type BoardCard, type BoardModel, COLUMNS, flatCards, holdColumn } from "./model";
import { type CardPos, isNavKey, isTextEntry, nextPos, tabStopRun } from "./nav";
import { PauseAllSwitch, setPausedAll } from "./PauseAllSwitch";
import { AVATAR_EMPTY, RunCard, useAnimateAvatars } from "./RunCard";
import { StopAllButton } from "./StopAllButton";
import { useDropStopAllOnClose } from "./ui";
import { type BoardStatus, useBoardList, useBoardModel } from "./useBoard";

/** Below this width the four columns become tabs. */
export const COLUMNS_MIN_WIDTH = 760;

export type BoardLayout = "columns" | "tabs";

/** "columns" or "tabs", from the board's own width. */
function useBoardLayout(ref: React.RefObject<HTMLElement | null>, forced?: BoardLayout) {
  const [layout, setLayout] = useState<BoardLayout>(forced ?? "columns");
  useLayoutEffect(() => {
    if (forced) return;
    const el = ref.current;
    if (!el || typeof ResizeObserver === "undefined") return;
    const read = () => setLayout(el.clientWidth >= COLUMNS_MIN_WIDTH ? "columns" : "tabs");
    read();
    const observer = new ResizeObserver(read);
    observer.observe(el);
    return () => observer.disconnect();
  }, [ref, forced]);
  return forced ?? layout;
}

/** How long a Needs you announcement stays in the live region before it is cleared. */
const ANNOUNCE_CLEAR_MS = 1000;

/** True after `ms`, so a fast load shows no skeleton at all. */
function useDelayed(ms: number): boolean {
  const [shown, setShown] = useState(ms <= 0);
  useEffect(() => {
    if (ms <= 0) return;
    const id = setTimeout(() => setShown(true), ms);
    return () => clearTimeout(id);
  }, [ms]);
  return shown;
}

/**
 * The team board (master plan 4.16, T18). It opens over the chat area with mod+B or from
 * the palette, and shows every run in four columns. It is a view: everything on it comes
 * from `runs.list` and the events the store already receives.
 */
export function TeamBoard(props: {
  onClose: () => void;
  onOpenBot: (botId: string) => void;
  layout?: BoardLayout;
}) {
  const { status, loaded, error, retry } = useBoardList();
  const connection = useAppStore((s) => s.connection);
  const offline = connection !== "open";
  const model = useBoardModel(loaded, offline);
  return (
    <TeamBoardView
      model={model}
      status={status}
      error={error}
      offline={offline}
      onRetry={retry}
      onClose={props.onClose}
      onOpenBot={props.onOpenBot}
      layout={props.layout}
    />
  );
}

export interface TeamBoardViewProps {
  model: BoardModel;
  status: BoardStatus;
  error: string | null;
  offline: boolean;
  onRetry: () => void;
  onClose: () => void;
  onOpenBot: (botId: string) => void;
  layout?: BoardLayout;
  /** How long loading shows nothing before the skeleton. Tests pass 0. */
  skeletonDelayMs?: number;
}

export function TeamBoardView(props: TeamBoardViewProps) {
  const { model, offline } = props;
  const rootRef = useRef<HTMLDivElement>(null);
  const layout = useBoardLayout(rootRef, props.layout);
  const settings = useAppStore((s) => s.settings);
  const paused = settings?.paused ?? false;
  const cap = settings?.maxConcurrentRuns ?? 1;
  const timeZone = settings?.timeZone ?? "UTC";
  const animate = useAnimateAvatars();
  const primary = useAppStore((s) => Object.values(s.bots).find((b) => b.isPrimary) ?? null);
  const showSkeleton = useDelayed(props.skeletonDelayMs ?? 200);

  // Offline before the first list: the store's runs are the last known state.
  const showCards = props.status === "ready" || (offline && props.status === "loading");

  useDropStopAllOnClose();

  // Done today puts the newest card on top. While the pointer or focus is in that column it
  // is held still (holdColumn), so the card under them does not move.
  const [donePointer, setDonePointer] = useState(false);
  const [doneFocus, setDoneFocus] = useState(false);
  const doneShown = useRef<string[] | null>(null);
  // An empty column has nothing to hold.
  const doneHeld = (donePointer || doneFocus) && (doneShown.current?.length ?? 0) > 0;
  const columns: Record<Column, BoardCard[]> = {
    ...model.columns,
    done: doneHeld ? holdColumn(doneShown.current ?? [], model.columns.done) : model.columns.done,
  };
  useEffect(() => {
    doneShown.current = columns.done.map((card) => card.run.id);
  });
  const holdDone = {
    onPointerEnter: () => setDonePointer(true),
    onPointerLeave: () => setDonePointer(false),
    onFocus: () => setDoneFocus(true),
    onBlur: (event: React.FocusEvent<HTMLElement>) => {
      if (!event.currentTarget.contains(event.relatedTarget as Node | null)) setDoneFocus(false);
    },
  };

  const runIds = Object.fromEntries(
    COLUMNS.map((c) => [c, flatCards(columns[c]).map((card) => card.run.id)]),
  ) as Record<Column, string[]>;
  const sizes = Object.fromEntries(COLUMNS.map((c) => [c, runIds[c].length])) as Record<
    Column,
    number
  >;

  const [tab, setTab] = useState<Column>("needs_you");
  // The run whose card was focused last. It is a run, not a place, so the tab stop follows
  // the card when it changes column.
  const [focusRunId, setFocusRunId] = useState<string | null>(null);
  // The card that has focus now, and the column it was in.
  const held = useRef<{ runId: string; column: Column } | null>(null);
  const pendingFocus = useRef<CardPos | null>(null);

  const visible: readonly Column[] = layout === "tabs" ? [tab] : COLUMNS;
  const tabStop = tabStopRun(runIds, visible, focusRunId);

  // Done today can leave the page with no pointerleave and no blur: another tab is picked,
  // or the board goes empty or back to loading. Its hold goes with it, so the column does
  // not come back still held.
  const doneOnPage = showCards && !model.empty && visible.includes("done");
  useEffect(() => {
    if (doneOnPage) return;
    setDonePointer(false);
    setDoneFocus(false);
  }, [doneOnPage]);

  const focusCard = (pos: CardPos) => {
    const el = rootRef.current?.querySelector<HTMLElement>(
      `[data-card-open][data-col="${pos.column}"][data-idx="${pos.index}"]`,
    );
    el?.focus();
    el?.scrollIntoView?.({ block: "nearest" });
  };

  // After a tab change from the arrow keys, focus the card in the new tab.
  // biome-ignore lint/correctness/useExhaustiveDependencies: runs after the tab renders.
  useEffect(() => {
    const pos = pendingFocus.current;
    if (pos && pos.column === tab) {
      pendingFocus.current = null;
      focusCard(pos);
    }
  }, [tab]);

  // A card that changes column is drawn again in its new place, and the browser drops its
  // focus. After each render, give focus back to the same run's card. If the run left the
  // board, focus the column it was in.
  useLayoutEffect(() => {
    const want = held.current;
    const root = rootRef.current;
    if (!want || !root) return;
    const active = document.activeElement;
    // Focus is on something real: nothing was lost.
    if (active !== null && active !== document.body) return;
    for (const el of root.querySelectorAll<HTMLElement>("[data-card-open]")) {
      if (el.dataset.run === want.runId) {
        el.focus();
        return;
      }
    }
    held.current = null;
    const column = root.querySelector<HTMLElement>(`[data-testid="board-column-${want.column}"]`);
    (column ?? root).focus();
  });

  // Focus that the user moves off a card is not held any more. A card that a render took
  // off the page is not connected, and that case is left to the effect above. When the
  // window itself loses focus the card stays the active element, and it is still held.
  const onBlur = (event: React.FocusEvent<HTMLDivElement>) => {
    const target = event.target as HTMLElement;
    if (!target.matches("[data-card-open]")) return;
    if (!target.isConnected || document.activeElement === target) return;
    held.current = null;
  };

  // A new card under Needs you is announced at once (master plan 10).
  const [announcement, setAnnouncement] = useState("");
  const seen = useRef<Set<string> | null>(null);
  useEffect(() => {
    if (!showCards) return;
    const cards = model.columns.needs_you;
    const ids = new Set(cards.map((c) => c.run.id));
    const before = seen.current;
    seen.current = ids;
    if (before === null) return;
    const fresh = cards.filter((c) => !before.has(c.run.id));
    if (fresh.length === 0) return;
    setAnnouncement(
      fresh
        .map((c) =>
          t("board.announceNeedsYou", { name: c.bot.name, title: c.title || t("board.noTitle") }),
        )
        .join(". "),
    );
  }, [model, showCards]);
  // Clear it after a moment, so the same words are read again the next time.
  useEffect(() => {
    if (announcement === "") return;
    const id = setTimeout(() => setAnnouncement(""), ANNOUNCE_CLEAR_MS);
    return () => clearTimeout(id);
  }, [announcement]);

  const onKeyDown = (event: React.KeyboardEvent<HTMLDivElement>) => {
    if (event.defaultPrevented) return;
    const target = event.target as HTMLElement;
    if (event.key === "Escape") {
      // Only for focus inside the board itself, not in a dialog or popover it opened. Esc
      // in a field stays with the field, so a typed answer is not lost.
      if (rootRef.current?.contains(target) && !isTextEntry(target)) {
        event.preventDefault();
        props.onClose();
      }
      return;
    }
    if (!target.matches("[data-card-open]") || !isNavKey(event.key)) return;
    if (event.metaKey || event.ctrlKey || event.altKey || event.shiftKey) return;
    const pos: CardPos = {
      column: target.dataset.col as Column,
      index: Number(target.dataset.idx),
    };
    const next = nextPos(pos, event.key, COLUMNS, sizes);
    if (!next) return;
    event.preventDefault();
    if (layout === "tabs" && next.column !== tab) {
      pendingFocus.current = next;
      setTab(next.column);
    } else {
      focusCard(next);
    }
  };

  const renderColumn = (column: Column) => {
    let index = 0;
    const cardProps = (card: BoardCard, nested: boolean) => {
      const pos = { column, index: index++ };
      return {
        card,
        nested,
        pos,
        tabStop: tabStop === card.run.id,
        offline,
        paused,
        timeZone,
        animate,
        onOpen: props.onOpenBot,
        onFocusCard: (runId: string) => {
          held.current = { runId, column };
          setFocusRunId(runId);
        },
      };
    };
    const renderCard = (card: BoardCard, nested: boolean): ReactNode => (
      <RunCard
        key={card.run.id}
        {...cardProps(card, nested)}
        renderHelper={(helper) => renderCard(helper, true)}
      />
    );
    return (
      <BoardColumn
        key={column}
        column={column}
        count={model.counts[column]}
        hideHeading={layout === "tabs"}
        holdProps={column === "done" ? holdDone : undefined}
      >
        {columns[column].map((card) => (
          <li key={card.run.id}>{renderCard(card, false)}</li>
        ))}
      </BoardColumn>
    );
  };

  const controls = (
    <>
      <PauseAllSwitch disabled={offline} />
      <StopAllButton count={model.activeCount} offline={offline} status={props.status} />
      <Tooltip content={t("board.capChange")}>
        <Button
          variant="text"
          className="tabular-nums text-muted"
          onClick={() => shell().openSettings("general")}
          data-testid="board-cap"
        >
          {cap === 1 ? t("board.capOne") : t("board.cap", { count: cap })}
        </Button>
      </Tooltip>
    </>
  );

  let body: ReactNode;
  if (showCards && model.empty) {
    body = (
      <div
        className="m-auto flex max-w-80 flex-col items-center gap-3 p-6 text-center"
        data-testid="board-empty"
      >
        {primary ? (
          <BotAvatar
            shape={primary.avatar.shape}
            color={primary.avatar.color}
            state="idle"
            size={AVATAR_EMPTY}
            animate={false}
          />
        ) : null}
        <p className="text-body text-muted">{t("board.empty")}</p>
        <Button variant="secondary" onClick={props.onClose}>
          {t("board.close")}
        </Button>
      </div>
    );
  } else if (showCards && layout === "columns") {
    body = (
      <div className="flex min-h-0 flex-1 gap-4 px-4 pb-4" data-testid="board-columns">
        {COLUMNS.map(renderColumn)}
      </div>
    );
  } else if (showCards) {
    body = (
      <Tabs.Root
        value={tab}
        onValueChange={(v) => setTab(v as Column)}
        className="flex min-h-0 flex-1 flex-col px-4 pb-4"
        data-testid="board-tabs"
      >
        <Tabs.List aria-label={t("board.title")} className="grid shrink-0 grid-cols-4 gap-0">
          {COLUMNS.map((c) => (
            <Tabs.Trigger key={c} value={c} shape="stacked">
              {t(`board.columns.${c}`)}
              <span
                className={cn(
                  "inline-flex h-5 min-w-5 items-center justify-center rounded-full bg-surface-3 px-1.5 text-caption tabular-nums",
                  c === "needs_you" && model.counts[c] > 0 && "bg-warning text-ink-on-fill",
                )}
              >
                <span className="sr-only">, </span>
                {model.counts[c]}
              </span>
            </Tabs.Trigger>
          ))}
        </Tabs.List>
        <Tabs.Content value={tab} className="flex min-h-0 flex-1 flex-col pt-3">
          {renderColumn(tab)}
        </Tabs.Content>
      </Tabs.Root>
    );
  } else if (props.status === "error") {
    body = (
      <div
        className="m-auto flex max-w-96 flex-col items-center gap-3 p-6 text-center"
        data-testid="board-error"
      >
        <p role="alert" className="text-body text-danger">
          {t("board.error", { reason: props.error ?? "" })}
        </p>
        <Button variant="secondary" onClick={props.onRetry}>
          {t("board.retry")}
        </Button>
      </div>
    );
  } else {
    body = (
      <div
        className="flex min-h-0 flex-1 gap-4 px-4 pb-4"
        data-testid="board-loading"
        aria-busy="true"
      >
        <span className="sr-only" role="status">
          {t("board.loading")}
        </span>
        {showSkeleton
          ? (layout === "tabs" ? ["needs_you"] : COLUMNS).map((c) => (
              <div key={c} className="flex flex-1 flex-col gap-2" aria-hidden="true">
                <Skeleton className="h-5 w-24" />
                <Skeleton className="h-20 rounded-card" />
                <Skeleton className="h-20 rounded-card" />
              </div>
            ))
          : null}
      </div>
    );
  }

  return (
    // biome-ignore lint/a11y/noStaticElementInteractions: the keys come from the cards inside.
    <div
      ref={rootRef}
      onKeyDown={onKeyDown}
      onBlur={onBlur}
      // Takes focus from a script only, as the last resort when a focused card goes away.
      tabIndex={-1}
      data-testid="team-board"
      data-layout={layout}
      data-paused={paused ? "true" : undefined}
      className="flex min-h-0 flex-1 flex-col bg-bg"
    >
      <div className="flex shrink-0 flex-col gap-2 px-4 pt-3 pb-3">
        <div className="flex items-center gap-4">
          <h2 className="mr-auto text-section font-semibold text-fg">{t("board.title")}</h2>
          {layout === "columns" ? controls : null}
          <IconButton
            label={`${t("board.close")} ${shortcutText("mod+b")}`}
            onClick={props.onClose}
            data-testid="board-close"
          >
            <X className="size-4" strokeWidth={1.5} aria-hidden="true" />
          </IconButton>
        </div>
        {layout === "tabs" ? (
          <div className="flex flex-wrap items-center gap-x-4 gap-y-2">{controls}</div>
        ) : null}
      </div>
      {paused ? (
        <div
          role="status"
          data-testid="paused-banner"
          className="mx-4 mb-3 flex shrink-0 flex-wrap items-center gap-x-3 gap-y-1 rounded-card border-l-4 border-warning bg-surface-2 px-3 py-2"
        >
          <Pause className="size-4 shrink-0 text-warning" strokeWidth={1.5} aria-hidden="true" />
          <p className="min-w-0 flex-1 text-body text-fg">{t("board.pausedBanner")}</p>
          <Button variant="secondary" disabled={offline} onClick={() => void setPausedAll(false)}>
            {t("board.resume")}
          </Button>
        </div>
      ) : null}
      {body}
      <div
        aria-live="assertive"
        aria-atomic="true"
        className="sr-only"
        data-testid="board-announcer"
      >
        {announcement}
      </div>
    </div>
  );
}
