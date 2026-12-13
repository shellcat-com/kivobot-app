import type { Bot } from "@kivobot/contracts";
import { BotAvatar, cn, FocusScope, IconButton, Tabs } from "@kivobot/ui";
import { X } from "lucide-react";
import { motion, useReducedMotion } from "motion/react";
import { type ReactNode, useEffect, useRef } from "react";
import { t } from "../../copy/en";
import { useBot, useSettings } from "../../hooks";
import type { WidthClass } from "../shell/layout";
import { useShell } from "../shell/store";
import { ActivityTab } from "./activity/ActivityTab";
import { DetailsTab } from "./details/DetailsTab";
import { MemoryTab } from "./memory/MemoryTab";
import { RoutinesTab } from "./routines/RoutinesTab";
import {
  EXTRA_TABS,
  PANEL_TABS,
  type PanelTab,
  tabForSection,
  usePanel,
  usePanelTabs,
} from "./store";

const EASE = [0.2, 0, 0, 1] as const;

/** True when a dialog, menu, or popover sits above the panel, so Esc belongs to it. */
function layerAbove(): boolean {
  return (
    document.querySelector(
      '[role="dialog"][data-state="open"], [role="alertdialog"][data-state="open"], [role="menu"], [data-radix-popper-content-wrapper]',
    ) !== null
  );
}

/** The focus scope's own mount and unmount focus moves are left to the effect below. */
const keepFocus = (event: Event) => event.preventDefault();

/**
 * The details panel (master plan 8.1 and 8.11). From 1200 px it sits beside the chat, from
 * 840 px it slides over the chat, and below that it is a bottom sheet. mod+I opens and
 * closes it (the shell's shortcut), and Esc closes it when nothing sits above it. Closing
 * loses nothing: unsaved text stays in the panel store. The bottom sheet is modal, so it
 * takes focus when it opens and keeps Tab inside.
 */
export function PanelFrame(props: { botId: string; layout: WidthClass; onClose: () => void }) {
  const bot = useBot(props.botId);
  const tab = usePanel((s) => s.tab);
  const setTab = usePanel((s) => s.setTab);
  const section = useShell((s) => s.panelSection);
  const rootRef = useRef<HTMLElement>(null);
  const reduce = useReducedMotion() ?? false;
  const { onClose } = props;
  const modal = props.layout === "narrow";

  // A section asked for by another feature, such as "runsOn" from the chat.
  useEffect(() => {
    const wanted = tabForSection(section);
    if (wanted) setTab(wanted);
  }, [section, setTab]);

  // The panel opened because the user asked: put focus on the open tab. A section asked for
  // by another feature takes focus itself, except in the sheet, where focus must be inside
  // from the start. On close, focus goes back where it was, if that is still on the page.
  useEffect(() => {
    const before = document.activeElement as HTMLElement | null;
    const active = rootRef.current?.querySelector<HTMLElement>('[role="tab"][data-state="active"]');
    if (modal || !useShell.getState().panelSection) active?.focus({ preventScroll: true });
    return () => {
      // The panel is gone by now. Focus that was inside it fell back to the page body.
      const now = document.activeElement;
      if ((now === null || now === document.body) && before?.isConnected) {
        before.focus({ preventScroll: true });
      }
    };
  }, [modal]);

  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      if (event.key !== "Escape" || event.defaultPrevented || layerAbove()) return;
      event.preventDefault();
      onClose();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [onClose]);

  if (!bot) return null;

  const body = <PanelBody bot={bot} tab={tab} onTab={setTab} onClose={onClose} />;
  const label = t("panels.label", { name: bot.name });

  if (props.layout === "narrow") {
    return (
      <>
        <motion.div
          className="kv-scrim fixed inset-0 z-30"
          initial={reduce ? false : { opacity: 0 }}
          animate={{ opacity: 1 }}
          transition={{ duration: 0.24, ease: EASE }}
          onClick={onClose}
          aria-hidden="true"
        />
        <motion.section
          ref={rootRef}
          role="dialog"
          aria-modal="true"
          aria-label={label}
          data-testid="details-panel"
          data-layout="narrow"
          initial={reduce ? false : { y: "100%" }}
          animate={{ y: 0 }}
          transition={{ duration: 0.24, ease: EASE }}
          className="fixed inset-x-0 bottom-0 z-40 flex max-h-(--sheet-max-height) flex-col rounded-t-sheet bg-surface-1 pb-[env(safe-area-inset-bottom)] shadow-2"
        >
          <FocusScope
            trapped
            loop
            onMountAutoFocus={keepFocus}
            onUnmountAutoFocus={keepFocus}
            className="flex min-h-0 flex-1 flex-col"
          >
            <div className="flex justify-center pt-2" aria-hidden="true">
              <span className="h-1 w-10 rounded-full bg-border-control" />
            </div>
            {body}
          </FocusScope>
        </motion.section>
      </>
    );
  }

  return (
    <motion.aside
      ref={rootRef}
      aria-label={label}
      data-testid="details-panel"
      data-layout={props.layout}
      initial={reduce ? false : { x: 24, opacity: 0 }}
      animate={{ x: 0, opacity: 1 }}
      transition={{ duration: 0.24, ease: EASE }}
      className={cn(
        "flex h-full w-(--panel-width) max-w-full shrink-0 flex-col bg-surface-1",
        props.layout === "wide"
          ? "border-l border-border"
          : "absolute inset-y-0 right-0 z-30 shadow-2",
      )}
    >
      {body}
    </motion.aside>
  );
}

function PanelBody(props: {
  bot: Bot;
  tab: PanelTab;
  onTab: (tab: PanelTab) => void;
  onClose: () => void;
}) {
  const { bot } = props;
  const { settings } = useSettings();
  const extras = usePanelTabs();
  const panes: Partial<Record<PanelTab, ReactNode>> = {
    details: <DetailsTab key={bot.id} bot={bot} />,
    activity: <ActivityTab key={bot.id} bot={bot} />,
    routines: <RoutinesTab key={bot.id} bot={bot} />,
    memory: <MemoryTab key={bot.id} bot={bot} />,
  };
  const labels: Partial<Record<PanelTab, string>> = {};
  for (const tab of EXTRA_TABS) {
    const entry = extras[tab];
    if (!entry || !(entry.visible?.(bot, settings) ?? true)) continue;
    const Pane = entry.component;
    panes[tab] = <Pane key={bot.id} bot={bot} />;
    labels[tab] = entry.label();
  }
  const tabs: PanelTab[] = [...PANEL_TABS, ...EXTRA_TABS.filter((tab) => tab in labels)];
  // A tab that went away, such as Screen when the browser is turned off, falls back to Details.
  const active: PanelTab = tabs.includes(props.tab) ? props.tab : "details";
  return (
    <Tabs.Root
      value={active}
      onValueChange={(v) => props.onTab(v as PanelTab)}
      className="flex min-h-0 flex-1 flex-col"
    >
      <div className="flex items-center gap-2 px-4 pt-3 [--avatar-ring:var(--surface-1)]">
        <BotAvatar
          shape={bot.avatar.shape}
          color={bot.avatar.color}
          state={bot.status.state}
          size={24}
          isPrimary={bot.isPrimary}
          animate={settings?.animateAvatars ?? true}
        />
        <h2 className="min-w-0 flex-1 truncate text-section font-semibold">{bot.name}</h2>
        <IconButton label={t("panels.close")} onClick={props.onClose} data-testid="panel-close">
          <X className="size-4" strokeWidth={1.5} aria-hidden="true" />
        </IconButton>
      </div>
      {/* Five tabs (with Screen) must fit the 360 px panel, so the row's edges stay narrow. */}
      <Tabs.List aria-label={t("panels.tabs.label")} className="mt-2 px-2">
        {tabs.map((tab) => (
          <Tabs.Trigger key={tab} value={tab} data-testid={`panel-tab-${tab}`} shape="tight">
            {labels[tab] ?? t(`panels.tabs.${tab as (typeof PANEL_TABS)[number]}`)}
          </Tabs.Trigger>
        ))}
      </Tabs.List>
      {tabs.map((tab) => (
        <Tabs.Content
          key={tab}
          value={tab}
          data-testid={`panel-pane-${tab}`}
          className="relative min-h-0 flex-1 overflow-y-auto px-4 pt-4 pb-6 [scrollbar-gutter:stable] focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-accent"
        >
          {active === tab ? panes[tab] : null}
        </Tabs.Content>
      ))}
    </Tabs.Root>
  );
}
