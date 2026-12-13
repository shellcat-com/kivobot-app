import { cn } from "@kivobot/ui";
import {
  type CSSProperties,
  type TransitionEvent,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  useSyncExternalStore,
} from "react";
import { flushSync } from "react-dom";
import { t } from "../../copy/en";
import { useAppStore, useBots, useConnectionStatus, useSettings } from "../../hooks";
import { CreateBotDialog } from "../bots/CreateBotDialog";
import { DeleteBotDialog } from "../bots/DeleteBotDialog";
import { SignInTerminalDialog } from "../connections/SignInTerminalDialog";
import { FirstRun } from "../onboarding/FirstRun";
import { useSettingsPanes } from "../settings/registry";
import { SettingsDialog } from "../settings/SettingsDialog";
import { UpdatesDialog } from "../updates/UpdatesDialog";
import { BottomBar } from "./BottomBar";
import { ChatArea, ChatSkeleton } from "./ChatArea";
import { CommandPalette } from "./CommandPalette";
import { ConnectionBanner } from "./ConnectionBanner";
import type { PaletteCommand } from "./commands";
import { shortcutAllowed, useShellKeys } from "./keys";
import { useWidthClass } from "./layout";
import { rosterSections, shortcutOrder } from "./roster";
import { useHeldSections } from "./rosterHold";
import { ShortcutsDialog } from "./ShortcutsDialog";
import { Sidebar, SidebarSkeleton } from "./Sidebar";
import { restoreSidebarFocus, toggleSidebar } from "./SidebarRail";
import { SidebarResizer } from "./SidebarResizer";
import { setColorScheme } from "./scheme";
import { shellCommands, stopBot } from "./shellCommands";
import { maxSidebarWidth, SIDEBAR_DEFAULT } from "./sidebarPrefs";
import { useSlot } from "./slots";
import { anyDialogOpen, shell, useShell } from "./store";
import { useMinuteTick } from "./time";

const BUSY = ["thinking", "working", "waiting_approval", "waiting_user"];

/** A little longer than `--duration-panel`: the slide ends by then even if no event came. */
const SLIDE_FALLBACK_MS = 400;
/** `--panel-width`, for when the token cannot be read. */
const PANEL_WIDTH = 360;

function reducedMotion(): boolean {
  return globalThis.matchMedia?.("(prefers-reduced-motion: reduce)").matches === true;
}

function subscribeResize(onChange: () => void): () => void {
  globalThis.addEventListener?.("resize", onChange);
  return () => globalThis.removeEventListener?.("resize", onChange);
}

/** The window's width in CSS px. It follows zoom, so the clamp holds at 200 %. */
function useViewportWidth(): number {
  return useSyncExternalStore(
    subscribeResize,
    () => globalThis.innerWidth ?? 1440,
    () => 1440,
  );
}

/** The details panel's width in px, from its token. */
function panelWidth(): number {
  if (typeof document === "undefined") return PANEL_WIDTH;
  const raw = getComputedStyle(document.documentElement).getPropertyValue("--panel-width");
  const value = Number.parseFloat(raw);
  return Number.isFinite(value) && value > 0 ? value : PANEL_WIDTH;
}

/**
 * The roster's fold as one slide (T48). Folding: the full roster stays, clipped, while the
 * aside's width shrinks to the rail's; when that ends the rail takes its place. Unfolding:
 * the full roster comes back first and the width grows. A second press mid-slide reverses
 * the width from where it is. With reduced motion the swap is instant.
 *
 * `sliding` is true only from a fold or unfold until its slide ends. The aside eases its
 * width only then, so a keyboard step, a reset, and a window resize change the width at once.
 */
function useSidebarSlide(collapsed: boolean) {
  const asideRef = useRef<HTMLElement>(null);
  const [railShown, setRailShown] = useState(collapsed);
  // Each fold or unfold gets a number, counted while rendering, so the commit that changes
  // the width also carries the transition. The slide runs until that number is marked ended.
  const fold = useRef({ collapsed, n: 0 });
  if (fold.current.collapsed !== collapsed) fold.current = { collapsed, n: fold.current.n + 1 };
  const [endedFold, setEndedFold] = useState(0);
  const sliding = endedFold !== fold.current.n;
  const view = collapsed && railShown ? "rail" : "full";
  useLayoutEffect(() => {
    const n = fold.current.n;
    if (!collapsed) setRailShown(false);
    if (reducedMotion()) {
      if (collapsed) setRailShown(true);
      setEndedFold(n);
      return;
    }
    // The width's transitionend ends the slide. This is the fallback when no event comes, such
    // as when the width had nothing to move; it waits while the slide still runs.
    let timer: ReturnType<typeof setTimeout>;
    const check = () => {
      const running = asideRef.current
        ?.getAnimations()
        .some((a) => a.playState === "running" || a.playState === "paused");
      if (running) {
        timer = setTimeout(check, SLIDE_FALLBACK_MS);
        return;
      }
      if (collapsed) setRailShown(true);
      setEndedFold(n);
    };
    timer = setTimeout(check, SLIDE_FALLBACK_MS);
    return () => clearTimeout(timer);
  }, [collapsed]);
  useLayoutEffect(() => restoreSidebarFocus(view), [view]);
  const onTransitionEnd = (event: TransitionEvent<HTMLElement>) => {
    if (event.target !== event.currentTarget || event.propertyName !== "width") return;
    if (collapsed) setRailShown(true);
    setEndedFold(fold.current.n);
  };
  return { view, sliding, onTransitionEnd, asideRef } as const;
}

/**
 * The app's layout (master plan 8.1 and 8.11). From 1200 px: roster, chat, and the details
 * panel side by side. From 840 px: roster and chat, with the panel over the chat. Below:
 * one pane, the roster first, a pushed chat with Back, and a bottom bar.
 */
export function AppShell() {
  const width = useWidthClass();
  const { ready, connection } = useConnectionStatus();
  const { settings } = useSettings();
  const { bots, byId } = useBots();
  const selectedId = useShell((s) => s.selectedBotId);
  const selectedGroupId = useShell((s) => s.selectedGroupId);
  const groups = useAppStore((s) => s.groups);
  const GroupChat = useSlot("groupChat");
  const narrowView = useShell((s) => s.narrowView);
  const panelOpen = useShell((s) => s.panelOpen);
  const boardOpen = useShell((s) => s.boardOpen);
  const Panel = useSlot("panel");
  const Board = useSlot("board");
  const SearchChats = useSlot("paletteSearch");
  const Snoozed = useSlot("snoozedGroup");
  const panes = useSettingsPanes();
  const now = useMinuteTick();
  const collapsed = useShell((s) => s.sidebarCollapsed);
  const storedWidth = useShell((s) => s.sidebarWidth);
  const viewport = useViewportWidth();
  const slide = useSidebarSlide(collapsed);
  const live = useMemo(
    () => rosterSections(bots, { snoozedGroup: Snoozed !== undefined, now }),
    [bots, Snoozed, now],
  );
  // The order the roster shows, held while the roster holds its own, so mod+1 to mod+9 open
  // the rows the user sees at those places.
  const sections = useHeldSections(live, slide.view);
  const order = shortcutOrder(sections);
  // A group chat in the chat column (T41). Bot shortcuts and the details panel then wait.
  const openGroupId =
    GroupChat && selectedGroupId !== null && groups[selectedGroupId] ? selectedGroupId : null;
  const selected = openGroupId === null && selectedId ? (byId[selectedId] ?? null) : null;

  // The tab title's "(n)" count belongs to features/notify (setBadge), its one writer.

  // Keep a valid bot selected: the current one, else the first in the roster.
  const orderIds = order.map((b) => b.id).join(",");
  const allIds = bots.map((b) => b.id).join(",");
  useEffect(() => {
    if (!ready) return;
    shell().selectIfMissing(allIds ? allIds.split(",") : [], orderIds ? orderIds.split(",") : []);
  }, [ready, orderIds, allIds]);

  // The open group was deleted, here or in another window: back to the bot.
  useEffect(() => {
    if (ready && selectedGroupId !== null && !groups[selectedGroupId]) shell().closeGroup();
  }, [ready, selectedGroupId, groups]);

  // Below 840 px the chat replaces the roster, so focus has to follow: the Back button
  // after a push, the bot's roster row after Back.
  const pushed = narrowView === "chat" && (selected !== null || openGroupId !== null) && !boardOpen;
  const pushedBot = useRef<{ pushed: boolean; id: string | null }>({ pushed, id: selectedId });
  useEffect(() => {
    const before = pushedBot.current;
    pushedBot.current = { pushed, id: pushed ? (openGroupId ?? selectedId) : null };
    if (before.pushed === pushed || width !== "narrow") return;
    const target = pushed
      ? '[data-testid="back-to-roster"]'
      : before.id
        ? `button[data-bot-id="${CSS.escape(before.id)}"], button[data-group-id="${CSS.escape(before.id)}"]`
        : null;
    if (target) document.querySelector<HTMLElement>(target)?.focus();
  }, [pushed, selectedId, openGroupId, width]);

  useShellKeys((action) => {
    const s = useShell.getState();
    const app = {
      ready,
      onboardingDone: settings?.onboardingDone === true,
      dialogOpen: anyDialogOpen(s),
    };
    if (!shortcutAllowed(action, app)) return false;
    switch (action.kind) {
      case "palette":
        // At once, so the palette's box has focus before the next key: keys typed straight
        // after mod+K go to the palette, not to the control that had focus.
        flushSync(() => s.setPalette(!s.paletteOpen));
        return true;
      case "searchChats":
        if (!SearchChats) return false;
        flushSync(() => s.openSearch());
        return true;
      case "newBot":
        if (connection !== "open") return false;
        s.setCreateBot(true);
        return true;
      case "switchBot": {
        const bot = order[action.index];
        if (!bot) return false;
        s.openBot(bot.id);
        return true;
      }
      case "stop":
        if (!selected || !BUSY.includes(selected.status.state)) return false;
        stopBot(selected.id);
        return true;
      case "panel":
        if (!Panel || !selected) return false;
        s.togglePanel();
        return true;
      case "board":
        if (!Board) return false;
        s.toggleBoard();
        return true;
      case "settings":
        s.openSettings();
        return true;
      case "shortcuts":
        s.setShortcuts(!s.shortcutsOpen);
        return true;
      case "sidebar":
        // On a phone the roster is the home screen and does not fold.
        if (width === "narrow") return false;
        toggleSidebar();
        return true;
    }
  });

  // The chat keeps 480 px or more: from 1200 px the open details panel takes its room too.
  const panelBeside = width === "wide" && Panel !== undefined && selected !== null && panelOpen;
  const widthMax = maxSidebarWidth(viewport, panelBeside ? panelWidth() : 0);
  const rosterWidth = Math.min(storedWidth, widthMax);
  const rosterStyle = { "--roster-width": `${rosterWidth}px` } as CSSProperties;

  const resetWidth: PaletteCommand[] =
    width === "narrow"
      ? []
      : [
          {
            id: "reset-sidebar-width",
            group: "actions",
            label: t("shell.palette.resetSidebarWidth"),
            keywords: ["sidebar", "roster", "width", "resize"],
            run: () => shell().setSidebarWidth(SIDEBAR_DEFAULT),
          },
        ];
  const commands = [
    ...shellCommands({
      order,
      selected,
      settings,
      hasBoard: Board !== undefined,
      hasPanel: Panel !== undefined,
      sections: panes.map((p) => ({ id: p.id, label: p.label })),
      setScheme: setColorScheme,
      sidebar: width === "narrow" ? null : { collapsed, toggle: toggleSidebar },
    }),
    ...resetWidth,
  ];

  const overlays = (
    <>
      <CreateBotDialog />
      <DeleteBotDialog />
      <SettingsDialog />
      <SignInTerminalDialog />
      {/* The one host of the Updates dialog (T51), so it also opens over a phone's chat view. */}
      <UpdatesDialog />
      <CommandPalette commands={commands} />
      <ShortcutsDialog />
    </>
  );

  if (!ready) {
    return (
      <div className="flex h-full" data-testid="shell-loading" aria-busy="true">
        <span className="sr-only" role="status">
          {t("shell.loading")}
        </span>
        {width !== "narrow" ? (
          <div
            className={cn("shrink-0", collapsed ? "w-16" : "w-(--roster-width)")}
            style={rosterStyle}
          >
            <SidebarSkeleton />
          </div>
        ) : null}
        <main className="flex min-w-0 flex-1 flex-col">
          <ConnectionBanner />
          <ChatSkeleton />
        </main>
      </div>
    );
  }

  if (settings && !settings.onboardingDone) {
    return (
      <div className="flex h-full flex-col">
        <ConnectionBanner />
        <div className="min-h-0 flex-1 overflow-y-auto">
          <FirstRun onDone={(botId) => shell().openBot(botId)} />
        </div>
        <SignInTerminalDialog />
      </div>
    );
  }

  const panel =
    Panel && selected && panelOpen ? (
      <Panel botId={selected.id} layout={width} onClose={() => shell().setPanel(false)} />
    ) : null;
  const board =
    Board && boardOpen ? (
      <Board onClose={() => shell().setBoard(false)} onOpenBot={(id) => shell().openBot(id)} />
    ) : null;

  const groupChat =
    GroupChat && openGroupId !== null ? (
      <GroupChat key={openGroupId} groupId={openGroupId} showBack={width === "narrow"} />
    ) : null;

  if (width === "narrow") {
    const showGroup = narrowView === "chat" && groupChat !== null && !boardOpen;
    const showChat = narrowView === "chat" && selected !== null && !boardOpen;
    return (
      <div className="flex h-full flex-col" data-testid="app-shell" data-width="narrow">
        <AppHeading />
        <ConnectionBanner />
        {/* On a phone the roster is the home screen, so it is the main content too. */}
        <main className="relative flex min-h-0 flex-1 flex-col">
          {board ??
            (showGroup ? (
              groupChat
            ) : showChat ? (
              <ChatArea botId={selected.id} showBack />
            ) : (
              <Sidebar onOpen={(id) => shell().openBot(id)} showSelection={false} />
            ))}
          {showChat ? panel : null}
        </main>
        {showChat || showGroup ? null : <BottomBar />}
        {overlays}
      </div>
    );
  }

  return (
    <div className="flex h-full" data-testid="app-shell" data-width={width}>
      <AppHeading />
      {/* The roster slides between its full width and the slim rail. Its content keeps its
          own width, so the edge moves over it instead of squeezing it (T48). */}
      <aside
        data-testid="roster-aside"
        data-collapsed={collapsed ? "true" : "false"}
        data-view={slide.view}
        data-sliding={slide.sliding ? "true" : undefined}
        ref={slide.asideRef}
        style={rosterStyle}
        onTransitionEnd={slide.onTransitionEnd}
        className={cn(
          // The width eases only for a fold or unfold, never for a resize.
          "shrink-0 overflow-hidden border-r border-border bg-surface-1",
          slide.sliding
            ? "transition-[width] duration-(--duration-panel) ease-standard motion-reduce:transition-none data-dragging:transition-none"
            : "transition-none",
          collapsed ? "w-16" : "w-(--roster-width)",
        )}
        aria-label={t("shell.roster")}
      >
        <div className={cn("h-full", slide.view === "rail" ? "w-16" : "w-(--roster-width)")}>
          <Sidebar
            onOpen={(id) => shell().openBot(id)}
            showSelection={!boardOpen}
            collapsible
            rail={slide.view === "rail"}
          />
        </div>
      </aside>
      <main className="relative flex min-w-0 flex-1 flex-col">
        {/* The drag edge is the first thing in main, so it sits in a landmark and keeps its
            place in the Tab order, between the roster and the chat. */}
        {collapsed ? null : <SidebarResizer width={rosterWidth} max={widthMax} />}
        <ConnectionBanner />
        {board ?? groupChat ?? <ChatArea botId={selected?.id ?? null} showBack={false} />}
        {width === "medium" ? panel : null}
      </main>
      {width === "wide" ? panel : null}
      {overlays}
    </div>
  );
}

/** The app's name as the page's heading, for screen readers, inside the banner landmark. */
function AppHeading() {
  return (
    <header className="sr-only">
      <h1>{t("shell.appName")}</h1>
    </header>
  );
}
