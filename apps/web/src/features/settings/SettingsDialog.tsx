import { Avatar, cn, Dialog, DialogClose, IconButton, Input, Kbd, ScrollArea } from "@kivobot/ui";
import { Search, X } from "lucide-react";
import { type ReactNode, useEffect, useRef, useState } from "react";
import { t } from "../../copy/en";
import { useSettings } from "../../hooks";
import { useWidthClass } from "../shell/layout";
import { useShell } from "../shell/store";
import "./panes";
import { GROUP_ORDER, panesMatching, type SettingsPaneEntry, useSettingsPanes } from "./registry";
import { SettingsQuery } from "./SettingsRow";

/**
 * The selected section's mark: a raised paper chip with its top right corner folded over, the
 * flap in the accent colour. The same fold the bots' avatars are made of, kept small.
 */
const FOLDED =
  "bg-(--card) font-medium text-fg shadow-(--card-edge) after:pointer-events-none after:absolute after:-top-px after:-right-px after:size-2.5 after:rounded-bl-[3px] after:bg-[linear-gradient(225deg,var(--sheet-rail)_50%,var(--accent)_50%)] after:content-['']";

/**
 * The side padding of the content column on a wide sheet. ScrollArea keeps 12 px on the right
 * of its viewport for the scrollbar, so the right side is 12 px less and the column sits in
 * the middle: 32 px on each side.
 */
const COLUMN_PAD = "pr-5 pl-8";

/** The links on the left, grouped, with the open section raised and folded. */
export function SettingsNav(props: {
  panes: SettingsPaneEntry[];
  current: string;
  onPick: (id: string) => void;
}) {
  return (
    <nav aria-label={t("settings.nav.label")} className="flex flex-col gap-4">
      {GROUP_ORDER.map((group) => {
        const items = props.panes.filter((p) => p.group === group);
        if (items.length === 0) return null;
        return (
          <div key={group} className="flex flex-col gap-0.5">
            <h3 className="px-2.5 pb-1 text-caption font-medium text-faint">
              {t(`settings.group.${group}`)}
            </h3>
            {items.map((pane) => {
              const Icon = pane.icon;
              const on = pane.id === props.current;
              return (
                <button
                  key={pane.id}
                  type="button"
                  aria-current={on ? "page" : undefined}
                  onClick={() => props.onPick(pane.id)}
                  data-testid={`settings-nav-${pane.id}`}
                  className={cn(
                    "relative flex h-(--menu-row-height) items-center gap-2.5 rounded-control px-2.5 text-left text-body",
                    on ? FOLDED : "text-muted hover:bg-(--hover-wash) hover:text-fg",
                  )}
                >
                  <Icon
                    className={cn("size-4 shrink-0", on ? "text-fg" : "text-faint")}
                    strokeWidth={1.5}
                    aria-hidden={true}
                  />
                  <span className="truncate">{pane.label}</span>
                </button>
              );
            })}
          </div>
        );
      })}
    </nav>
  );
}

/** On a narrow screen the sections are a row of chips under the search box. */
function SettingsChips(props: {
  panes: SettingsPaneEntry[];
  current: string;
  onPick: (id: string) => void;
}) {
  const row = useRef<HTMLElement>(null);
  const { current } = props;
  // The row scrolls sideways, so the open section's chip can start off screen. Bring it in,
  // when the row first shows and each time the section changes.
  useEffect(() => {
    row.current
      ?.querySelector(`[data-chip="${CSS.escape(current)}"]`)
      ?.scrollIntoView({ inline: "nearest", block: "nearest" });
  }, [current]);
  return (
    <nav
      ref={row}
      aria-label={t("settings.nav.label")}
      // The padding above and below leaves room for a chip's focus ring inside the scroll box.
      // The scroll padding stops a chip at the side gutter, not flush with the screen edge.
      className="-mx-4 -mt-1 flex scroll-px-4 gap-1.5 overflow-x-auto px-4 pt-1 pb-1 [scrollbar-width:none]"
    >
      {props.panes.map((pane) => {
        const on = pane.id === props.current;
        return (
          <button
            key={pane.id}
            type="button"
            aria-current={on ? "page" : undefined}
            data-chip={pane.id}
            onClick={() => props.onPick(pane.id)}
            data-testid={`settings-nav-${pane.id}`}
            className={cn(
              "flex h-(--menu-row-height) shrink-0 items-center rounded-full px-3 text-body",
              on
                ? "bg-(--card) font-medium text-fg shadow-(--card-edge)"
                : "text-muted hover:bg-(--hover-wash) hover:text-fg",
            )}
          >
            {pane.label}
          </button>
        );
      })}
    </nav>
  );
}

/** The user at the foot of the rail. It opens General, where the name and time zone live. */
function YouButton(props: { onOpen: () => void }) {
  const { settings } = useSettings();
  const name = settings?.userName.trim() ?? "";
  return (
    <button
      type="button"
      onClick={props.onOpen}
      title={t("settings.you.open")}
      data-testid="settings-you"
      className="flex items-center gap-2.5 rounded-card px-2 py-2 text-left hover:bg-(--hover-wash)"
    >
      <span aria-hidden="true" className="contents">
        <Avatar name={name || t("settings.you.noName")} size={32} />
      </span>
      <span className="flex min-w-0 flex-col">
        <span className="truncate text-body font-medium text-fg">
          {name || t("settings.you.noName")}
        </span>
        <span className="truncate text-caption font-normal text-muted">
          {name ? t("settings.you.edit") : t("settings.you.addName")}
        </span>
      </span>
    </button>
  );
}

/**
 * The pane's scroll area. It opens at the top (the caller keys it by pane), and while the
 * content sits under the header a soft fade shows that there is more above.
 */
function PaneScroll(props: { label: string; children: ReactNode }) {
  const box = useRef<HTMLDivElement>(null);
  const [scrolled, setScrolled] = useState(false);
  useEffect(() => {
    const viewport = box.current?.querySelector<HTMLElement>("[data-radix-scroll-area-viewport]");
    if (!viewport) return;
    const onScroll = () => setScrolled(viewport.scrollTop > 2);
    viewport.addEventListener("scroll", onScroll, { passive: true });
    return () => viewport.removeEventListener("scroll", onScroll);
  }, []);
  return (
    <div ref={box} className="relative min-h-0 flex-1">
      <ScrollArea className="h-full" label={props.label}>
        {props.children}
      </ScrollArea>
      <div
        aria-hidden="true"
        data-testid="settings-fade"
        data-on={scrolled || undefined}
        className="pointer-events-none absolute inset-x-0 top-0 h-8 bg-linear-to-b from-(--sheet-ground) to-transparent opacity-0 transition-opacity duration-(--duration-popover) ease-standard data-on:opacity-100"
      />
    </div>
  );
}

/**
 * Settings (master plan 8.7): a large sheet. On the left a full-height rail with the search
 * box, the grouped sections, and the user at the foot. On the right a slim header (the open
 * section and Close) over a centred column that scrolls under it. The search box filters
 * rows by title across every pane.
 */
export function SettingsDialog() {
  const open = useShell((s) => s.settingsOpen);
  const section = useShell((s) => s.settingsSection);
  const pick = useShell((s) => s.setSettingsSection);
  const close = useShell((s) => s.closeSettings);
  const panes = useSettingsPanes();
  const width = useWidthClass();
  const [query, setQuery] = useState("");
  const search = useRef<HTMLInputElement>(null);
  const current = panes.find((p) => p.id === section) ?? panes[0];
  const searching = query.trim() !== "";
  const matches = panesMatching(panes, query);
  const narrow = width === "narrow";
  const goTo = (id: string) => {
    setQuery("");
    pick(id);
  };

  // "/" moves to the search box, unless the user is typing somewhere.
  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => {
      const target = e.target as HTMLElement | null;
      const typing =
        target !== null &&
        (["INPUT", "TEXTAREA", "SELECT"].includes(target.tagName) || target.isContentEditable);
      if (e.key === "/" && !typing && !e.metaKey && !e.ctrlKey) {
        e.preventDefault();
        search.current?.focus();
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [open]);

  const searchBox = (
    <div className="relative">
      <Search
        className="pointer-events-none absolute top-1/2 left-2.5 size-4 -translate-y-1/2 text-faint"
        strokeWidth={1.5}
        aria-hidden="true"
      />
      <Input
        ref={search}
        type="search"
        autoFocus={!narrow}
        value={query}
        onChange={(e) => setQuery(e.target.value)}
        placeholder={t("settings.search")}
        aria-label={t("settings.search")}
        className="pr-8 pl-8"
        data-testid="settings-search"
      />
      <Kbd className="pointer-events-none absolute top-1/2 right-2 -translate-y-1/2">/</Kbd>
    </div>
  );

  const body = searching ? (
    matches.length === 0 ? (
      <p className="py-12 text-center text-body text-muted" role="status">
        {t("settings.noMatch")}
      </p>
    ) : (
      <div className="flex flex-col gap-10">
        {matches.map((pane) => {
          const Pane = pane.component;
          return (
            <section key={pane.id} aria-label={pane.label} className="flex flex-col gap-4">
              <h2 className="flex items-center gap-2 px-1 text-caption font-medium text-faint">
                <pane.icon className="size-3.5" strokeWidth={1.5} aria-hidden={true} />
                {pane.label}
              </h2>
              <Pane />
            </section>
          );
        })}
      </div>
    )
  ) : current ? (
    <current.component />
  ) : null;

  const where = searching ? t("settings.searchResults") : (current?.label ?? "");
  const WhereIcon = searching ? Search : current?.icon;

  const closeButton = (
    <DialogClose asChild>
      <IconButton label={t("settings.close")} noTooltip className="-mr-1.5">
        <X className="size-4" strokeWidth={1.5} aria-hidden="true" />
      </IconButton>
    </DialogClose>
  );

  const content = (
    // `--settings-dock`: the width of a panel docked on the sheet's right edge, such as the
    // theme editor (T27). The content makes room for it.
    <div className="flex min-h-0 min-w-0 flex-1 flex-col bg-(--sheet-ground) pr-(--settings-dock,0px)">
      {narrow ? null : (
        // The header shares the content's column, so its title sits over the cards' left
        // edge. The right padding stands in for the scroll area's own 12 px gutter.
        <header className="h-14 shrink-0 pr-3">
          <div
            className={cn(
              "mx-auto flex h-full w-full max-w-(--sheet-content-width) items-center gap-2.5",
              COLUMN_PAD,
            )}
          >
            {WhereIcon ? (
              <WhereIcon className="size-4 text-faint" strokeWidth={1.5} aria-hidden={true} />
            ) : null}
            <h2
              className="min-w-0 flex-1 truncate text-body font-semibold"
              data-testid="settings-where"
            >
              {where}
            </h2>
            {closeButton}
          </div>
        </header>
      )}
      <PaneScroll
        key={searching ? "search" : (current?.id ?? "")}
        label={current?.label ?? t("settings.title")}
      >
        <div
          className={cn(
            "mx-auto flex w-full max-w-(--sheet-content-width) flex-col pb-12",
            narrow ? "pt-4 pr-1 pl-4" : cn(COLUMN_PAD, "pt-2"),
          )}
        >
          {body}
        </div>
      </PaneScroll>
    </div>
  );

  return (
    <Dialog
      bare
      open={open}
      onOpenChange={(next) => {
        if (!next) {
          close();
          setQuery("");
        }
      }}
      title={t("settings.title")}
      closeLabel={t("settings.close")}
      className={cn(
        "gap-0! overflow-hidden! bg-(--sheet-ground)! p-0!",
        narrow
          ? "h-[calc(100dvh-var(--space-4))]! max-h-none! w-[calc(100vw-var(--space-4))]! rounded-sheet!"
          : "h-[min(calc(var(--space-12)*16),calc(100dvh-var(--space-12)))]! max-h-none! w-[min(calc(var(--space-12)*22),calc(100vw-var(--space-12)))]! rounded-sheet!",
      )}
    >
      <SettingsQuery.Provider value={query}>
        {narrow ? (
          <div className="flex min-h-0 flex-1 flex-col" data-testid="settings-dialog">
            <div className="flex shrink-0 flex-col gap-3 bg-(--sheet-rail) px-4 pt-3 pb-3 shadow-[0_1px_0_0_var(--border)]">
              <div className="flex items-center justify-between">
                <span aria-hidden="true" className="text-section font-semibold">
                  {t("settings.title")}
                </span>
                {closeButton}
              </div>
              {searchBox}
              {searching ? null : (
                <SettingsChips panes={panes} current={current?.id ?? ""} onPick={goTo} />
              )}
            </div>
            {content}
          </div>
        ) : (
          <div
            className="grid min-h-0 flex-1 grid-cols-[calc(var(--space-12)*5)_1fr]"
            data-testid="settings-dialog"
          >
            <aside className="flex min-h-0 flex-col gap-4 bg-(--sheet-rail) px-3 pt-5 pb-3 shadow-[1px_0_0_0_var(--border)]">
              <span aria-hidden="true" className="px-2.5 text-title font-semibold">
                {t("settings.title")}
              </span>
              {searchBox}
              <div className="-mx-1 min-h-0 flex-1 overflow-y-auto px-1">
                <SettingsNav
                  panes={searching ? matches : panes}
                  current={searching ? "" : (current?.id ?? "")}
                  onPick={goTo}
                />
              </div>
              <YouButton onOpen={() => goTo("general")} />
            </aside>
            {content}
          </div>
        )}
      </SettingsQuery.Provider>
    </Dialog>
  );
}
