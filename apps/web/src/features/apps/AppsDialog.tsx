import type { AppInfo } from "@kivobot/contracts";
import { Button, cn, Dialog, Input, ScrollArea, Skeleton } from "@kivobot/ui";
import { ChevronRight, Globe, Plus, Search } from "lucide-react";
import { type RefObject, useEffect, useId, useMemo, useRef, useState } from "react";
import { t } from "../../copy/en";
import { useWidthClass } from "../shell";
import { AppDetail } from "./AppDetail";
import { AppRow } from "./AppRow";
import { CustomConnectorForm } from "./CustomConnectorForm";
import {
  ALL,
  type AppGroup,
  categories,
  categoryLabel,
  filterApps,
  groupApps,
  isAvailable,
  linkedIds,
} from "./catalog";
import { RegistryView } from "./RegistryView";
import { appsUi, useAppsUi } from "./ui";
import { type AppsState, useApp, useApps, useOnline } from "./useApps";

/**
 * The Apps catalogue (master plan 8.9, J21). Opened by the Apps button, the palette, a
 * Connect card, or a bot's details. Three views: the list, one app's detail, and the custom
 * connector form. Drawn by whichever component holds the dialog host (see ui.ts).
 */
export function AppsDialog() {
  const open = useAppsUi((s) => s.open);
  return open ? <OpenDialog /> : null;
}

function OpenDialog() {
  const view = useAppsUi((s) => s.view);
  const state = useApps({ refresh: true });
  // The apps that were linked when the dialog opened stay in Connected until it closes, so
  // a row never moves while the pointer or the focus is on it.
  const [pinned, setPinned] = useState<Set<string> | null>(null);
  useEffect(() => {
    if (pinned === null && state.status === "ready") setPinned(linkedIds(state.apps));
  }, [pinned, state.status, state.apps]);

  return (
    <Dialog
      open
      onOpenChange={(open) => {
        if (!open) appsUi().close();
      }}
      title={t("apps.title")}
      description={view.kind === "list" ? t("apps.intro") : undefined}
      closeLabel={t("apps.close")}
      className="h-[min(calc(var(--space-12)*14),calc(100dvh-var(--space-8)))]! w-[min(calc(var(--space-12)*20),calc(100vw-var(--space-8)))]! overflow-hidden!"
    >
      {view.kind === "detail" ? (
        <DetailView appId={view.appId} />
      ) : view.kind === "custom" ? (
        <CustomConnectorForm key={view.prefill?.registryName ?? "own"} prefill={view.prefill} />
      ) : view.kind === "registry" ? (
        <RegistryView />
      ) : (
        <AppList state={state} pinned={pinned ?? new Set()} />
      )}
    </Dialog>
  );
}

function DetailView(props: { appId: string }) {
  const app = useApp(props.appId);
  useEffect(() => {
    // A removed connector, or an id the list does not have: back to the list.
    if (!app) appsUi().setView({ kind: "list" });
  }, [app]);
  return app ? <AppDetail app={app} /> : null;
}

const openDetail = (app: AppInfo) => appsUi().setView({ kind: "detail", appId: app.id });
const openCustom = () => appsUi().setView({ kind: "custom" });
const openRegistry = () => appsUi().setView({ kind: "registry" });

export function AppList(props: { state: AppsState; pinned: ReadonlySet<string> }) {
  const searchId = useId();
  const query = useAppsUi((s) => s.query);
  const category = useAppsUi((s) => s.category);
  const online = useOnline();
  const { state } = props;
  const chips = useMemo(() => categories(state.apps), [state.apps]);
  const shown = useMemo(
    () => filterApps(state.apps, category, query),
    [state.apps, category, query],
  );
  const listRef = useRef<HTMLDivElement>(null);
  const scrolled = useScrolled(listRef);

  return (
    <div className="flex min-h-0 flex-1 flex-col gap-3">
      <div className="flex flex-col gap-3">
        <div className="relative">
          <label htmlFor={searchId} className="sr-only">
            {t("apps.search.label")}
          </label>
          <Search
            className="pointer-events-none absolute top-1/2 left-3 size-4 -translate-y-1/2 text-muted"
            strokeWidth={1.5}
            aria-hidden="true"
          />
          <Input
            id={searchId}
            type="search"
            value={query}
            autoFocus
            placeholder={t("apps.search.placeholder")}
            className="w-full pl-9"
            onChange={(e) => appsUi().setQuery(e.target.value)}
            onKeyDown={(e) => {
              // Enter opens the first match, so a keyboard user does not have to Tab there.
              const first = shown.find(isAvailable);
              if (e.key === "Enter" && first) {
                e.preventDefault();
                openDetail(first);
              }
            }}
            data-testid="apps-search"
          />
        </div>
        {chips.length > 0 ? (
          <fieldset className="m-0 flex min-w-0 gap-2 overflow-x-auto border-0 p-0 pb-1">
            <legend className="sr-only">{t("apps.categories.label")}</legend>
            {[ALL, ...chips].map((chip) => {
              const on = chip === category;
              return (
                <button
                  key={chip}
                  type="button"
                  aria-pressed={on}
                  onClick={() => appsUi().setCategory(chip)}
                  data-testid={`apps-chip-${chip}`}
                  className={cn(
                    "h-8 shrink-0 whitespace-nowrap rounded-full px-3 text-small",
                    on ? "bg-fg font-medium text-bg" : "bg-surface-2 text-fg hover:bg-surface-3",
                  )}
                >
                  {chip === ALL ? t("apps.categories.all") : categoryLabel(chip)}
                </button>
              );
            })}
          </fieldset>
        ) : null}
        {!online ? (
          <p role="status" className="text-small text-muted">
            {t("apps.readOnly")}
          </p>
        ) : null}
      </div>
      {/* Once the list moves under the search and the chips, a hairline marks the edge. */}
      <div
        ref={listRef}
        data-scrolled={scrolled}
        className={cn(
          "-mx-1 flex min-h-0 flex-1 flex-col border-t px-1",
          scrolled ? "border-border" : "border-transparent",
        )}
      >
        <ScrollArea className="min-h-0 flex-1" label={t("apps.title")}>
          <Body state={state} shown={shown} pinned={props.pinned} query={query} />
        </ScrollArea>
      </div>
    </div>
  );
}

/** Whether the scroll pane inside `ref` has moved from the top. */
function useScrolled(ref: RefObject<HTMLElement | null>): boolean {
  const [scrolled, setScrolled] = useState(false);
  useEffect(() => {
    const viewport = ref.current?.querySelector<HTMLElement>("[data-radix-scroll-area-viewport]");
    if (!viewport) return;
    const update = () => setScrolled(viewport.scrollTop > 0);
    update();
    viewport.addEventListener("scroll", update, { passive: true });
    return () => viewport.removeEventListener("scroll", update);
  }, [ref]);
  return scrolled;
}

function Body(props: {
  state: AppsState;
  shown: AppInfo[];
  pinned: ReadonlySet<string>;
  query: string;
}) {
  const { state } = props;
  // Two columns from the medium width class (840 px), one below, as the shell does.
  const columns = useWidthClass() === "narrow" ? "grid-cols-1" : "grid-cols-2";
  const groups = useMemo(() => groupApps(props.shown, props.pinned), [props.shown, props.pinned]);

  if (state.status === "loading") {
    return (
      <div role="status" className="flex flex-col gap-3 pt-1" data-testid="apps-loading">
        <p className="text-small text-muted">{t("apps.loading")}</p>
        <div className={cn("grid gap-x-4 gap-y-1", columns)}>
          {[0, 1, 2, 3, 4, 5].map((i) => (
            <div key={i} className="flex items-center gap-3 p-2">
              <Skeleton className="size-10 shrink-0 rounded-card" />
              <div className="flex flex-1 flex-col gap-2">
                <Skeleton className="h-4 w-24" />
                <Skeleton className="h-3 w-full" />
              </div>
              <Skeleton className="h-(--control-height) w-(--state-button-width)" />
            </div>
          ))}
        </div>
      </div>
    );
  }
  if (state.status === "error") {
    return (
      <div role="alert" className="flex flex-col items-start gap-3 pt-1" data-testid="apps-error">
        <p className="text-body text-danger">
          {t("apps.loadFailed", { reason: state.error ?? "" })}
        </p>
        <Button variant="secondary" onClick={state.retry}>
          {t("apps.retry")}
        </Button>
      </div>
    );
  }
  if (groups.length === 0) {
    return (
      <div role="status" className="flex flex-col items-start gap-2 pt-1" data-testid="apps-empty">
        <p className="font-medium">{t("apps.empty.title")}</p>
        <p className="text-small text-muted">{t("apps.empty.hint")}</p>
        <div className="flex flex-wrap gap-2">
          {props.query.trim() ? (
            <Button
              variant="secondary"
              icon={<GlobeIcon />}
              onClick={openRegistry}
              data-testid="apps-empty-registry"
            >
              {t("appsDepth.emptyRegistry", { query: props.query.trim() })}
            </Button>
          ) : null}
          <Button variant="secondary" icon={<PlusIcon />} onClick={openCustom}>
            {t("apps.addCustom")}
          </Button>
          {props.query ? (
            <Button variant="text" onClick={() => appsUi().setQuery("")}>
              {t("apps.empty.clear")}
            </Button>
          ) : null}
        </div>
      </div>
    );
  }
  return (
    <div className="flex flex-col gap-4 pb-3" data-testid="apps-list">
      {groups.map(({ group, apps }) =>
        group === "notAvailable" ? (
          <ClosedGroup key={group} apps={apps} columns={columns} />
        ) : (
          <Group key={group} group={group} apps={apps} columns={columns} />
        ),
      )}
      <div className="flex flex-wrap justify-center gap-2 pt-1">
        <Button
          variant="secondary"
          icon={<GlobeIcon />}
          onClick={openRegistry}
          title={t("appsDepth.findMoreHint")}
          data-testid="apps-find-more"
        >
          {t("appsDepth.findMore")}
        </Button>
        <Button
          variant="secondary"
          icon={<PlusIcon />}
          onClick={openCustom}
          data-testid="apps-add-custom"
        >
          {t("apps.addCustom")}
        </Button>
      </div>
    </div>
  );
}

function PlusIcon() {
  return <Plus className="size-4" strokeWidth={1.5} aria-hidden="true" />;
}

function GlobeIcon() {
  return <Globe className="size-4" strokeWidth={1.5} aria-hidden="true" />;
}

/**
 * A group's heading stays at the top of the pane while its rows scroll under it, on the
 * dialog's own surface so nothing shows through.
 */
const STICKY_HEADING =
  "sticky top-0 z-10 flex bg-surface-1 px-3 pt-2 pb-2 text-section font-semibold";

/** How many rows a group has. A glance aid only; the list itself tells a screen reader. */
function Count(props: { n: number }) {
  return (
    <span aria-hidden="true" className="text-caption font-medium text-muted tabular-nums">
      {props.n}
    </span>
  );
}

function Group(props: {
  group: Exclude<AppGroup, "notAvailable">;
  apps: AppInfo[];
  columns: string;
}) {
  const headingId = useId();
  return (
    <section aria-labelledby={headingId} data-testid={`apps-group-${props.group}`}>
      <h3 id={headingId} className={cn(STICKY_HEADING, "items-baseline gap-2")}>
        {t(`apps.groups.${props.group}`)}
        <Count n={props.apps.length} />
      </h3>
      <ul className={cn("grid gap-x-3 gap-y-1", props.columns)}>
        {props.apps.map((app) => (
          <AppRow key={app.id} app={app} onOpen={openDetail} />
        ))}
      </ul>
    </section>
  );
}

/** The closed group: apps that cannot connect yet, each with its reason. */
function ClosedGroup(props: { apps: AppInfo[]; columns: string }) {
  return (
    <details className="group" data-testid="apps-group-notAvailable">
      <summary
        className={cn(
          STICKY_HEADING,
          "cursor-pointer list-none items-center gap-1 rounded-control [&::-webkit-details-marker]:hidden",
        )}
      >
        <ChevronRight
          className="size-4 transition-transform duration-(--duration-popover) group-open:rotate-90"
          strokeWidth={1.5}
          aria-hidden="true"
        />
        {t("apps.groups.notAvailableCount", { count: props.apps.length })}
      </summary>
      <ul className={cn("grid gap-x-3 gap-y-1", props.columns)}>
        {props.apps.map((app) => (
          <AppRow key={app.id} app={app} onOpen={openDetail} />
        ))}
      </ul>
    </details>
  );
}
