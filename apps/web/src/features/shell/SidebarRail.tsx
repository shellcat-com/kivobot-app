import type { Bot } from "@kivobot/contracts";
import { BotAvatar, cn, IconButton, Tooltip } from "@kivobot/ui";
import { PanelLeftOpen, Plus } from "lucide-react";
import type { HTMLAttributes } from "react";
import { t } from "../../copy/en";
import { useSettings } from "../../hooks";
import { shortcutText } from "./keys";
import { WithBotMenu } from "./RosterRow";
import { type RosterSections, rowLabel, rowPreview, rowStatus } from "./roster";
import { useSlot } from "./slots";
import { shell, useShell } from "./store";
import { YourMenu } from "./YourMenu";

/**
 * The selected bot in the rail sits on a small raised paper card with its top right corner
 * folded over in the accent, the same fold as the Settings rail.
 */
const SELECTED =
  "bg-(--card) shadow-(--card-edge) [--avatar-ring:var(--card)] after:pointer-events-none after:absolute after:top-0 after:right-0 after:size-2.5 after:rounded-bl-[3px] after:bg-[linear-gradient(225deg,var(--surface-1)_50%,var(--accent)_50%)] after:content-['']";

/** A bot's name and, while it works or waits, its status; else its last message. */
function railTip(bot: Bot) {
  const status = rowStatus(bot);
  const line = status?.text ?? rowPreview(bot);
  return (
    <span className="flex max-w-60 flex-col gap-0.5 py-0.5">
      <span className="font-semibold">{bot.name}</span>
      {line ? <span className="truncate opacity-80">{line}</span> : null}
    </span>
  );
}

function RailBot(props: {
  bot: Bot;
  selected: boolean;
  dimmed: boolean;
  now: number;
  size: 40 | 32;
  onOpen: (id: string) => void;
}) {
  const { bot } = props;
  const { settings } = useSettings();
  const unread = bot.status.unread > 0;
  return (
    <WithBotMenu bot={bot}>
      <span className="relative inline-flex">
        <Tooltip content={railTip(bot)} side="right" delayDuration={200}>
          <button
            type="button"
            data-testid="rail-bot"
            data-bot-id={bot.id}
            aria-current={props.selected ? "page" : undefined}
            aria-label={rowLabel(bot, props.now)}
            onClick={() => props.onOpen(bot.id)}
            className={cn(
              "relative flex size-12 items-center justify-center rounded-card",
              props.selected
                ? SELECTED
                : "hover:bg-(--hover-wash) hover:[--avatar-ring:var(--surface-2)]",
              props.dimmed && "opacity-60",
            )}
          >
            <BotAvatar
              shape={bot.avatar.shape}
              color={bot.avatar.color}
              state={bot.status.state}
              size={props.size}
              isPrimary={bot.isPrimary}
              animate={settings?.animateAvatars ?? true}
            />
          </button>
        </Tooltip>
        {unread ? (
          <span
            aria-hidden="true"
            data-testid="rail-unread"
            className="pointer-events-none absolute top-1 left-1 size-2.5 rounded-full border-2 border-surface-1 bg-fg"
          />
        ) : null}
      </span>
    </WithBotMenu>
  );
}

/**
 * The roster folded to a slim rail (T32): Expand, the primary bot, the other bots with their
 * state badges, then New bot, Apps, and your avatar at the bottom. Hidden bots stay in the
 * full roster.
 */
export function SidebarRail(props: {
  sections: RosterSections;
  selectedId: string | null;
  /** The open group chat (T41). */
  selectedGroupId?: string | null;
  offline: boolean;
  now: number;
  onOpen: (id: string) => void;
  holdProps: HTMLAttributes<HTMLElement>;
  onToggle: () => void;
}) {
  const { sections } = props;
  const Apps = useSlot("appsButton");
  const Groups = useSlot("railGroups");
  const setCreateBot = useShell((s) => s.setCreateBot);
  const others = [...sections.needsYou, ...sections.pinned, ...sections.rest, ...sections.snoozed];
  // Hidden bots stay in the full roster, except the open one: the rail shows it at the end,
  // marked, so the selection never disappears.
  const openHidden = sections.hidden.find((b) => b.id === props.selectedId) ?? null;
  const bot = (b: Bot, size: 40 | 32 = 40) => (
    <li key={b.id} className="flex justify-center">
      <RailBot
        bot={b}
        size={size}
        selected={b.id === props.selectedId}
        dimmed={props.offline || sections.snoozed.includes(b)}
        now={props.now}
        onOpen={props.onOpen}
      />
    </li>
  );
  return (
    <div
      data-testid="sidebar-rail"
      className="flex h-full min-h-0 w-16 animate-[kv-fade_var(--duration-press)_var(--ease)] flex-col items-center bg-surface-1 [--avatar-ring:var(--surface-1)]"
    >
      <div className="flex shrink-0 flex-col items-center pt-3 pb-2">
        <IconButton
          label={`${t("shell.expandSidebar")} ${shortcutText("mod+\\")}`}
          onClick={props.onToggle}
          data-testid="sidebar-toggle"
          aria-expanded={false}
          className="text-muted"
        >
          <PanelLeftOpen className="size-4" strokeWidth={1.5} aria-hidden="true" />
        </IconButton>
      </div>
      {/* A plain scroller with no gutter, so the avatars sit in the middle of the rail. */}
      <div className="min-h-0 w-full flex-1 overflow-y-auto overflow-x-hidden [scrollbar-width:none]">
        <nav
          aria-label={t("shell.bots")}
          className="flex flex-col items-center pt-1 pb-2"
          {...props.holdProps}
        >
          <ul className="flex flex-col gap-1">{sections.primary ? bot(sections.primary) : null}</ul>
          {sections.primary && others.length > 0 ? (
            <span aria-hidden="true" className="my-2 h-px w-6 bg-border" />
          ) : null}
          <ul className="flex flex-col gap-1">{others.map((b) => bot(b))}</ul>
          {Groups ? (
            <Groups
              selectedId={props.selectedGroupId ?? null}
              dimmed={props.offline}
              now={props.now}
            />
          ) : null}
          {openHidden ? (
            <>
              <span aria-hidden="true" className="my-2 h-px w-6 bg-border" />
              <span className="pb-1 text-caption text-faint">{t("shell.hiddenShort")}</span>
              <ul className="flex flex-col gap-1" aria-label={t("shell.sectionHidden")}>
                {bot(openHidden)}
              </ul>
            </>
          ) : null}
        </nav>
      </div>
      <div className="flex shrink-0 flex-col items-center gap-1.5 border-t border-border pt-2.5 pb-3">
        <IconButton
          label={`${t("shell.newBot")} ${shortcutText("mod+n")}`}
          onClick={() => setCreateBot(true)}
          disabled={props.offline}
          disabledReason={t("shell.needsDaemon")}
          variant="secondary"
          data-testid="new-bot"
          className="size-9 rounded-full!"
        >
          <Plus className="size-4" strokeWidth={1.5} aria-hidden="true" />
        </IconButton>
        {Apps ? <Apps variant="rail" /> : null}
        <YourMenu variant="rail" />
      </div>
    </div>
  );
}

type SidebarView = "full" | "rail";

/** Where focus goes once the roster's new content is on screen. Null: focus stays put. */
let pendingFocus: { view: SidebarView; botId: string | null } | null = null;

/**
 * Folds or unfolds the roster. When focus was inside the roster, it moves into the new view
 * once that view is on screen: to the same bot when it had a bot's row or avatar, else to
 * the fold button. Focus anywhere else stays where it was.
 */
export function setSidebarCollapsedKeepingFocus(collapsed: boolean): void {
  const active = document.activeElement;
  const aside = document.querySelector('[data-testid="roster-aside"]');
  // The resize edge sits next to the aside, not in it, and leaves with the full roster, so it
  // counts as inside.
  const focusInside =
    active instanceof HTMLElement &&
    (aside?.contains(active) === true ||
      active.closest('[data-testid="sidebar-resizer"]') !== null);
  const botId = focusInside
    ? (active.closest("[data-bot-id]")?.getAttribute("data-bot-id") ?? null)
    : null;
  pendingFocus = focusInside ? { view: collapsed ? "rail" : "full", botId } : null;
  shell().setSidebarCollapsed(collapsed);
}

/** Opens or closes the rail. It waits while the resize edge is being dragged. */
export function toggleSidebar(): void {
  if (document.querySelector('[data-testid="roster-aside"][data-dragging]')) return;
  setSidebarCollapsedKeepingFocus(!shell().sidebarCollapsed);
}

/**
 * The shell calls this when the roster shows `view`. Focus that waited for that view moves
 * in; a wait for the other view (the slide was reversed) is dropped.
 */
export function restoreSidebarFocus(view: SidebarView): void {
  const want = pendingFocus;
  if (!want) return;
  pendingFocus = null;
  if (want.view !== view) return;
  const aside = document.querySelector('[data-testid="roster-aside"]');
  const same = want.botId
    ? aside?.querySelector<HTMLElement>(`button[data-bot-id="${CSS.escape(want.botId)}"]`)
    : null;
  (same ?? aside?.querySelector<HTMLElement>('[data-testid="sidebar-toggle"]'))?.focus();
}
