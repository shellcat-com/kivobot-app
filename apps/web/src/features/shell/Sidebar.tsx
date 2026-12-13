import { cn, IconButton, ScrollArea, Skeleton } from "@kivobot/ui";
import { PanelLeftClose, Plus, Search } from "lucide-react";
import {
  type FocusEvent,
  type HTMLAttributes,
  type KeyboardEvent,
  useEffect,
  useMemo,
} from "react";
import { t } from "../../copy/en";
import { useBots, useConnectionStatus } from "../../hooks";
import { shortcutText } from "./keys";
import { PrimaryBotHero } from "./PrimaryBotHero";
import { RosterSection } from "./RosterSection";
import { rosterSections } from "./roster";
import { releaseRoster, rosterFocus, rosterPointer, useHeldSections } from "./rosterHold";
import { SidebarRail, toggleSidebar } from "./SidebarRail";
import { useSlot } from "./slots";
import { useShell } from "./store";
import { useMinuteTick } from "./time";
import { YourMenu } from "./YourMenu";

/** True when `el` shows a focus ring: focus came from the keyboard, not from a click. */
function hasKeyboardFocus(el: EventTarget): boolean {
  return el instanceof Element && el === document.activeElement && el.matches(":focus-visible");
}

/**
 * Tells rosterHold when the pointer is over the roster and when keyboard focus is in it. A
 * click leaves focus on the clicked row, and that holds nothing: only focus with a visible
 * ring does. The hold ends when the roster leaves the screen.
 */
function useRosterHoldProps(): HTMLAttributes<HTMLElement> {
  useEffect(() => releaseRoster, []);
  return {
    onPointerEnter: () => rosterPointer(true),
    // Each move starts the wait again, so only a pointer at rest lets go.
    onPointerMove: () => rosterPointer(true),
    onPointerLeave: () => rosterPointer(false),
    onFocus: (event: FocusEvent<HTMLElement>) => rosterFocus(hasKeyboardFocus(event.target)),
    // A key pressed on a clicked row turns its focus ring on.
    onKeyUp: (event: KeyboardEvent<HTMLElement>) => rosterFocus(hasKeyboardFocus(event.target)),
    onBlur: (event: FocusEvent<HTMLElement>) => {
      if (!event.currentTarget.contains(event.relatedTarget as Node | null)) rosterFocus(false);
    },
  };
}

/** A small round button in the roster's header. */
const ROUND = "size-8 rounded-full!";

/**
 * The roster: Collapse, Search and New bot at the top, the primary bot, Needs you, Pinned,
 * Bots, the Snoozed group (T24), Hidden bots, and your avatar, which opens Your menu.
 * `collapsible` rosters fold to the slim rail (T32); the phone's roster is home and does not.
 * The shell says which of the two to show with `rail`, since the full roster stays on screen
 * while it slides shut (T48).
 */
export function Sidebar(props: {
  onOpen: (id: string) => void;
  showSelection: boolean;
  collapsible?: boolean;
  rail?: boolean;
}) {
  const { bots } = useBots();
  const { connection } = useConnectionStatus();
  const selectedGroupId = useShell((s) => (props.showSelection ? s.selectedGroupId : null));
  // While a group chat is open, no bot row is the open one (T41).
  const selectedId = useShell((s) =>
    props.showSelection && s.selectedGroupId === null ? s.selectedBotId : null,
  );
  const setCreateBot = useShell((s) => s.setCreateBot);
  const setPalette = useShell((s) => s.setPalette);
  // Where the roster is headed. While it slides shut the full roster is still shown, and its
  // button then opens it again.
  const folding = useShell((s) => s.sidebarCollapsed) && props.collapsible === true;
  const collapsed = props.collapsible === true && (props.rail ?? folding);
  const Snoozed = useSlot("snoozedGroup");
  const HeaderMark = useSlot("rosterHeaderMark");
  const Apps = useSlot("appsButton");
  const Groups = useSlot("rosterGroups");
  const now = useMinuteTick();
  const live = useMemo(
    () => rosterSections(bots, { snoozedGroup: Snoozed !== undefined, now }),
    [bots, Snoozed, now],
  );
  const sections = useHeldSections(live, collapsed ? "rail" : "full");
  const holdProps = useRosterHoldProps();
  const offline = connection !== "open";
  const onlyPrimary = sections.primary !== null && bots.filter((b) => !b.isPrimary).length === 0;

  if (collapsed) {
    return (
      <SidebarRail
        sections={sections}
        selectedGroupId={selectedGroupId}
        selectedId={selectedId}
        offline={offline}
        now={now}
        onOpen={props.onOpen}
        holdProps={holdProps}
        onToggle={toggleSidebar}
      />
    );
  }

  return (
    <div
      data-testid="sidebar"
      className={cn(
        "flex h-full min-h-0 flex-col bg-surface-1 [--avatar-ring:var(--surface-1)]",
        // The phone's roster fades in after Back. The folding one only slides.
        !props.collapsible && "kv-fade",
      )}
    >
      <div className="flex items-center gap-1.5 px-3 pt-3 pb-1">
        {props.collapsible ? (
          <IconButton
            label={`${t(folding ? "shell.expandSidebar" : "shell.collapseSidebar")} ${shortcutText("mod+\\")}`}
            onClick={toggleSidebar}
            data-testid="sidebar-toggle"
            aria-expanded={!folding}
            className="-ml-1 text-muted"
          >
            <PanelLeftClose className="size-4" strokeWidth={1.5} aria-hidden="true" />
          </IconButton>
        ) : null}
        <div className="ml-auto flex items-center gap-1.5">
          {HeaderMark ? <HeaderMark /> : null}
          <IconButton
            label={`${t("shell.search")} ${shortcutText("mod+k")}`}
            onClick={() => setPalette(true)}
            variant="secondary"
            data-testid="roster-search"
            className={ROUND}
          >
            <Search className="size-4" strokeWidth={1.5} aria-hidden="true" />
          </IconButton>
          <IconButton
            label={`${t("shell.newBot")} ${shortcutText("mod+n")}`}
            onClick={() => setCreateBot(true)}
            disabled={offline}
            disabledReason={t("shell.needsDaemon")}
            variant="secondary"
            data-testid="new-bot"
            className={ROUND}
          >
            <Plus className="size-4" strokeWidth={1.5} aria-hidden="true" />
          </IconButton>
        </div>
      </div>
      {/* "Your bots": the Bots section inside is already a region called Bots. */}
      <ScrollArea className="min-h-0 flex-1" label={t("shell.roster")}>
        <nav
          aria-label={t("shell.bots")}
          className="flex min-w-0 flex-col gap-2 px-2 pb-3"
          {...holdProps}
        >
          {sections.primary ? (
            <PrimaryBotHero
              bot={sections.primary}
              selected={sections.primary.id === selectedId}
              dimmed={offline}
              now={now}
              onOpen={props.onOpen}
            />
          ) : null}
          <RosterSection
            title={t("shell.sectionNeedsYou")}
            bots={sections.needsYou}
            selectedId={selectedId}
            dimmed={offline}
            now={now}
            onOpen={props.onOpen}
          />
          <RosterSection
            title={t("shell.sectionPinned")}
            bots={sections.pinned}
            selectedId={selectedId}
            dimmed={offline}
            now={now}
            onOpen={props.onOpen}
          />
          <RosterSection
            title={t("shell.sectionBots")}
            bots={sections.rest}
            selectedId={selectedId}
            dimmed={offline}
            now={now}
            onOpen={props.onOpen}
          />
          {Groups ? <Groups selectedId={selectedGroupId} dimmed={offline} now={now} /> : null}
          {onlyPrimary ? (
            <button
              type="button"
              onClick={() => setCreateBot(true)}
              className="mx-2 rounded-card border border-dashed border-border px-3 py-3 text-left text-small text-muted hover:bg-surface-2"
            >
              {t("shell.newBotHint")}
            </button>
          ) : null}
          {Snoozed && sections.snoozed.length > 0 ? <Snoozed bots={sections.snoozed} /> : null}
          <RosterSection
            title={t("shell.sectionHidden")}
            bots={sections.hidden}
            selectedId={selectedId}
            dimmed={offline}
            now={now}
            collapsible
            onOpen={props.onOpen}
          />
        </nav>
      </ScrollArea>
      <div className="flex items-center gap-1 border-t border-border px-2 py-2">
        <YourMenu variant="sidebar" />
        {/* On a phone the bottom bar holds Apps. */}
        {Apps && props.collapsible ? <Apps variant="sidebar" /> : null}
      </div>
    </div>
  );
}

/** The roster's shape while the first snapshot loads. */
export function SidebarSkeleton() {
  return (
    <div className="flex h-full flex-col gap-3 bg-surface-1 p-3" aria-hidden="true">
      <Skeleton className="h-(--control-height)" />
      <Skeleton className="mx-auto size-16 rounded-full" />
      {[0, 1, 2, 3].map((i) => (
        <div key={i} className="flex items-center gap-3">
          <Skeleton className="size-(--avatar-md) rounded-full" />
          <div className="flex flex-1 flex-col gap-1.5">
            <Skeleton className="h-3 w-1/2" />
            <Skeleton className="h-3 w-4/5" />
          </div>
        </div>
      ))}
    </div>
  );
}
