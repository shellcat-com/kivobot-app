import type { Bot, Connection, ModelInfo } from "@kivobot/contracts";
import { Button, cn, Input, Kbd } from "@kivobot/ui";
import { Check, Star } from "lucide-react";
import { type KeyboardEvent, useCallback, useEffect, useMemo, useRef, useState } from "react";
import { call } from "../../../client/rpc";
import { t } from "../../../copy/en";
import { isReady, useConnections } from "../../../hooks";
import {
  BillingLabel,
  ModelTag,
  notReadyReason,
  providerName,
  selectProvider,
} from "../../connections";
import { providerOrder } from "../../connections/status";
import { shell } from "../../shell";
import { isComposingKey } from "./MessageBox";
import {
  billingFor,
  currentEffort,
  type EffortOption,
  effortOptions,
  flatRows,
  isCurrent,
  type ModelRow,
  type ModelSection,
  modelSections,
  railEntries,
  rowTags,
} from "./picker";

// The model picker's panel (T33): the providers on the left, search, favourites, and models
// in the middle, the effort levels on the right, and the billing line once at the bottom.
// Keyboard first: typing searches, the arrows move, Enter chooses, Cmd+1 to Cmd+9 choose a
// favourite, Esc closes. Below 840 px the rail and the efforts become rows of chips.

export interface PickedModel {
  connection: Connection;
  model: ModelInfo | null;
  effort: string | null;
}

interface ModelsEntry {
  models: ModelInfo[] | undefined;
  loading: boolean;
  error: string | null;
}

/** Each ready provider's models, read when the picker opens (the daemon caches them). */
function usePickerModels(connections: readonly Connection[]) {
  const [state, setState] = useState<Record<string, ModelsEntry>>({});
  const ids = connections.map((c) => c.id).join(",");
  const load = useCallback((id: string) => {
    setState((s) => ({ ...s, [id]: { models: s[id]?.models, loading: true, error: null } }));
    call("connections.models", { connectionId: id })
      .then((r) =>
        setState((s) => ({ ...s, [id]: { models: r.models, loading: false, error: null } })),
      )
      .catch((e: unknown) =>
        setState((s) => ({
          ...s,
          [id]: {
            models: s[id]?.models,
            loading: false,
            error: e instanceof Error ? e.message : String(e),
          },
        })),
      );
  }, []);
  useEffect(() => {
    for (const id of ids.split(",").filter(Boolean)) load(id);
  }, [ids, load]);
  const replace = useCallback((id: string, models: ModelInfo[]) => {
    setState((s) => ({ ...s, [id]: { models, loading: false, error: null } }));
  }, []);
  return { state, load, replace };
}

function effortWord(effort: string): string {
  const known = t(`chat.model.efforts.${effort}` as never);
  return known.startsWith("chat.") ? effort : known;
}

function modelLabel(model: ModelInfo | null): string {
  return model === null ? t("picker.defaultModel") : model.label;
}

/** The next element in a list of focusable elements, for the arrow keys. */
function step(list: HTMLElement[], from: Element | null, by: 1 | -1): HTMLElement | undefined {
  if (list.length === 0) return undefined;
  const at = list.indexOf(from as HTMLElement);
  if (at === -1) return list[by === 1 ? 0 : list.length - 1];
  return list[Math.max(0, Math.min(list.length - 1, at + by))];
}

function isPrintable(event: KeyboardEvent): boolean {
  return event.key.length === 1 && !event.metaKey && !event.ctrlKey && !event.altKey;
}

function RailItem(props: {
  connection: Connection;
  own: boolean;
  ready: boolean;
  chosen: boolean;
  narrow: boolean;
  onChoose: () => void;
  onSetUp: () => void;
}) {
  const name = providerName(props.connection);
  if (!props.ready) {
    const reason = notReadyReason(props.connection);
    return (
      <li
        className={cn(
          "flex items-center gap-2 rounded-control px-2 text-small text-faint",
          props.narrow ? "min-h-11 shrink-0" : "min-h-(--menu-row-height)",
        )}
        data-testid="picker-provider"
        data-connection={props.connection.id}
        data-ready="false"
      >
        <span className="min-w-0 flex-1 truncate" title={reason ?? undefined}>
          {name}
          {reason ? (
            <span className="sr-only"> {t("picker.notReady", { provider: name, reason })}</span>
          ) : null}
        </span>
        <button
          type="button"
          data-rail-item
          data-testid="picker-set-up"
          aria-label={t("picker.setUpLabel", { provider: name })}
          onClick={props.onSetUp}
          className="shrink-0 rounded-control px-1.5 py-0.5 text-caption text-muted underline-offset-2 hover:bg-(--hover-wash) hover:text-fg hover:underline focus-visible:outline-2 focus-visible:outline-accent"
        >
          {t("picker.setUp")}
        </button>
      </li>
    );
  }
  return (
    <li className={props.narrow ? "shrink-0" : undefined}>
      <button
        type="button"
        data-rail-item
        data-testid="picker-provider"
        data-connection={props.connection.id}
        data-ready="true"
        aria-pressed={props.chosen}
        tabIndex={props.chosen ? 0 : -1}
        onClick={props.onChoose}
        className={cn(
          "flex w-full items-center gap-2 rounded-control px-2 text-left text-small hover:bg-(--hover-wash) focus-visible:outline-2 focus-visible:outline-accent",
          props.narrow ? "min-h-11 border border-border" : "min-h-(--menu-row-height)",
          props.chosen ? "bg-surface-3 font-medium text-fg" : "text-muted",
        )}
      >
        <span className="min-w-0 flex-1 truncate">{name}</span>
        {props.own ? (
          <span
            className="shrink-0 rounded-full bg-surface-2 px-1.5 text-caption text-muted"
            data-testid="picker-this-bot"
          >
            {t("picker.thisBot")}
          </span>
        ) : null}
      </button>
    </li>
  );
}

function ModelRowView(props: {
  row: ModelRow;
  connection: Connection;
  current: boolean;
  active: boolean;
  showProvider: boolean;
  narrow: boolean;
  onPick: () => void;
  onActive: () => void;
  onStar: () => void;
}) {
  const { row, connection } = props;
  const label = modelLabel(row.model);
  return (
    <li className="group flex items-center gap-1" data-testid="picker-row">
      <button
        type="button"
        data-model-row
        data-key={row.key}
        data-testid="picker-model"
        data-connection={row.connectionId}
        data-model={row.model?.id ?? ""}
        aria-current={props.current || undefined}
        tabIndex={props.active ? 0 : -1}
        onClick={props.onPick}
        onFocus={props.onActive}
        onMouseEnter={props.onActive}
        className={cn(
          "flex min-w-0 flex-1 items-center gap-2 rounded-control px-2 text-left text-small hover:bg-(--hover-wash) focus-visible:outline-2 focus-visible:outline-accent",
          props.narrow ? "min-h-11" : "min-h-(--menu-row-height)",
          props.active ? "bg-surface-3" : null,
        )}
      >
        <Check
          className={cn("size-4 shrink-0", props.current ? "text-fg" : "invisible")}
          strokeWidth={1.5}
          aria-hidden="true"
        />
        <span className="min-w-0 flex-1 truncate">
          {label}
          {props.showProvider ? (
            <span className="text-muted"> · {providerName(connection)}</span>
          ) : null}
        </span>
        {row.model
          ? rowTags(connection, row.model).map((tag) => <ModelTag key={tag} tag={tag} />)
          : null}
        {row.model?.isDefault ? (
          <span className="shrink-0 text-caption text-faint">{t("picker.defaultTag")}</span>
        ) : null}
        {row.shortcut !== null ? <Kbd keys={`mod+${row.shortcut}`} className="shrink-0" /> : null}
      </button>
      {row.model ? (
        <button
          type="button"
          data-star
          data-testid="picker-star"
          tabIndex={-1}
          aria-pressed={row.model.favorite}
          aria-label={t(row.model.favorite ? "picker.unfavorite" : "picker.favorite", {
            model: label,
          })}
          title={t(row.model.favorite ? "picker.unfavorite" : "picker.favorite", {
            model: label,
          })}
          onClick={props.onStar}
          className={cn(
            "flex shrink-0 items-center justify-center rounded-control hover:bg-(--hover-wash) focus-visible:outline-2 focus-visible:outline-accent",
            props.narrow ? "size-11" : "size-(--control-height)",
            row.model.favorite ? "text-fg" : "text-faint",
          )}
        >
          <Star
            className={cn("size-4", row.model.favorite ? "fill-current" : null)}
            strokeWidth={1.5}
            aria-hidden="true"
          />
        </button>
      ) : null}
    </li>
  );
}

function EffortItem(props: {
  option: EffortOption;
  checked: boolean;
  focusable: boolean;
  narrow: boolean;
  onPick: () => void;
}) {
  const { option } = props;
  return (
    <li className={props.narrow ? "shrink-0" : undefined}>
      <button
        type="button"
        data-effort-item
        data-testid="picker-effort"
        data-effort={option.effort ?? ""}
        aria-pressed={props.checked}
        tabIndex={props.focusable ? 0 : -1}
        onClick={props.onPick}
        className={cn(
          "flex w-full items-center gap-2 rounded-control px-2 text-left text-small hover:bg-(--hover-wash) focus-visible:outline-2 focus-visible:outline-accent",
          props.narrow ? "min-h-11 border border-border" : "min-h-(--menu-row-height)",
          props.checked ? "font-medium text-fg" : "text-muted",
        )}
      >
        <Check
          className={cn("size-4 shrink-0", props.checked ? "text-fg" : "invisible")}
          strokeWidth={1.5}
          aria-hidden="true"
        />
        <span className="min-w-0 flex-1 truncate">
          {option.effort === null ? t("picker.defaultTag") : effortWord(option.effort)}
        </span>
        {option.isDefault && option.effort !== null ? (
          <span className="shrink-0 text-caption text-faint">{t("picker.defaultTag")}</span>
        ) : null}
      </button>
    </li>
  );
}

function SectionHeading(props: { children: React.ReactNode; id: string }) {
  return (
    <h3 id={props.id} className="px-2 pt-2 pb-1 text-caption font-medium text-muted">
      {props.children}
    </h3>
  );
}

export function PickerPanel(props: {
  bot: Bot;
  narrow: boolean;
  onPick(choice: PickedModel): void;
  /** The saved answer for another provider's model, with a way to clear it. */
  onResetChoice(): void;
  /** Closes the picker before Settings opens. */
  onClose(): void;
}) {
  const { bot, narrow } = props;
  const { connections, byId } = useConnections();
  const rail = useMemo(
    () => railEntries(bot, connections, isReady, providerOrder),
    [bot, connections],
  );
  const readyConnections = useMemo(
    () => rail.filter((r) => r.ready).map((r) => r.connection),
    [rail],
  );
  const { state, load, replace } = usePickerModels(readyConnections);
  const models = useMemo(
    () => Object.fromEntries(Object.entries(state).map(([id, e]) => [id, e.models])),
    [state],
  );
  const [chosen, setChosen] = useState(bot.connectionId);
  const [query, setQuery] = useState("");
  const [activeKey, setActiveKey] = useState<string | null>(null);
  const [starError, setStarError] = useState<string | null>(null);
  const search = useRef<HTMLInputElement>(null);
  const root = useRef<HTMLDivElement>(null);

  const sections = modelSections({ rail, models, chosen, query });
  const rows = flatRows(sections);
  // Before the user moves, the active row is the bot's current model, or the first row.
  const fallback =
    rows.find((r) => isCurrent(bot, r.connectionId, r.model) && !r.key.startsWith("fav"))?.key ??
    rows.find((r) => isCurrent(bot, r.connectionId, r.model))?.key ??
    rows[0]?.key ??
    null;
  const active = rows.find((r) => r.key === activeKey) ?? rows.find((r) => r.key === fallback);
  const activeConnection = active ? byId[active.connectionId] : byId[chosen];
  const efforts = effortOptions(active?.model ?? null);
  const checkedEffort = active ? currentEffort(bot, active.connectionId, active.model) : null;

  // The search box takes focus once the picker has opened, so typing searches at once.
  useEffect(() => {
    const id = requestAnimationFrame(() => search.current?.focus());
    return () => cancelAnimationFrame(id);
  }, []);

  const pick = (row: ModelRow, effort: string | null) => {
    const connection = byId[row.connectionId];
    if (!connection) return;
    props.onPick({ connection, model: row.model, effort });
  };

  const pickRow = (row: ModelRow) => pick(row, currentEffort(bot, row.connectionId, row.model));

  const star = async (row: ModelRow) => {
    if (!row.model) return;
    setStarError(null);
    try {
      const result = await call("connections.setModelPrefs", {
        connectionId: row.connectionId,
        modelId: row.model.id,
        favorite: !row.model.favorite,
      });
      replace(row.connectionId, result.models);
    } catch (e) {
      setStarError(
        t("picker.couldNotStar", { reason: e instanceof Error ? e.message : String(e) }),
      );
    }
  };

  const setUp = (connection: Connection) => {
    props.onClose();
    selectProvider(connection.id);
    shell().openSettings("providers");
  };

  const focusAll = (selector: string) => [
    ...(root.current?.querySelectorAll<HTMLElement>(selector) ?? []),
  ];

  const onKeyDown = (event: KeyboardEvent<HTMLDivElement>) => {
    // Cmd+1 to Cmd+9 (Ctrl on other systems, and in a browser that keeps Cmd for its tabs).
    if ((event.metaKey || event.ctrlKey) && /^[1-9]$/.test(event.key)) {
      const row = rows.find((r) => r.shortcut === Number(event.key) && r.key.startsWith("fav"));
      const favorite =
        row ??
        flatRows(modelSections({ rail, models, chosen, query: "" })).find(
          (r) => r.shortcut === Number(event.key),
        );
      if (favorite) {
        event.preventDefault();
        pickRow(favorite);
      }
      return;
    }
    const target = event.target as HTMLElement;
    const inSearch = target === search.current;
    const inRail = target.hasAttribute("data-rail-item");
    const inRow = target.hasAttribute("data-model-row");
    const inStar = target.hasAttribute("data-star");
    const inEffort = target.hasAttribute("data-effort-item");
    const back = narrow ? "ArrowLeft" : "ArrowUp";
    const forth = narrow ? "ArrowRight" : "ArrowDown";

    if (inSearch) {
      if (event.key === "ArrowDown" || event.key === "ArrowUp") {
        event.preventDefault();
        const list = focusAll("[data-model-row]");
        (event.key === "ArrowDown" ? list[0] : list[list.length - 1])?.focus();
      } else if (event.key === "Enter" && active && !isComposingKey(event)) {
        event.preventDefault();
        pickRow(active);
      }
      return;
    }
    // Space presses a focused button; every other letter or digit goes to the search.
    const pressesButton = event.key === " " && target.tagName === "BUTTON";
    if (isPrintable(event) && !inSearch && !pressesButton) {
      // Type to search from anywhere in the panel.
      search.current?.focus();
      return;
    }
    if (inRow || inStar) {
      if (event.key === "ArrowDown" || event.key === "ArrowUp") {
        event.preventDefault();
        const list = focusAll("[data-model-row]");
        const from = inStar ? target.previousElementSibling : target;
        const at = list.indexOf(from as HTMLElement);
        if (event.key === "ArrowUp" && at <= 0) search.current?.focus();
        else step(list, from, event.key === "ArrowDown" ? 1 : -1)?.focus();
      } else if (event.key === "ArrowRight" && inRow) {
        event.preventDefault();
        (target.nextElementSibling as HTMLElement | null)?.focus();
      } else if (event.key === "ArrowLeft" && inStar) {
        event.preventDefault();
        (target.previousElementSibling as HTMLElement | null)?.focus();
      }
      return;
    }
    if (inRail || inEffort) {
      if (event.key !== back && event.key !== forth) return;
      event.preventDefault();
      const list = focusAll(inRail ? "[data-rail-item]" : "[data-effort-item]");
      const next = step(list, target, event.key === forth ? 1 : -1);
      next?.focus();
      // In the rail, the provider follows the focus.
      const id = next?.getAttribute("data-connection");
      if (inRail && id && next?.getAttribute("data-ready") === "true") {
        setChosen(id);
        setQuery("");
        setActiveKey(null);
      }
    }
  };

  const chosenEntry = state[chosen];
  const billingConnection = activeConnection ?? byId[bot.connectionId];
  const sectionTitle = (s: ModelSection) => {
    if (s.kind === "favorites") return t("picker.favorites");
    const c = s.connectionId ? byId[s.connectionId] : undefined;
    const name = c ? providerName(c) : "";
    return s.kind === "models" ? t("picker.models", { provider: name }) : name;
  };
  const savedChoice = bot.otherModelChoice ?? null;

  return (
    // biome-ignore lint/a11y/noStaticElementInteractions: the arrow keys move between the controls inside.
    <div
      ref={root}
      data-testid="model-picker-panel"
      onKeyDown={onKeyDown}
      className={cn("flex min-h-0 flex-col", narrow ? "gap-3" : "max-h-(--list-max-height)")}
    >
      <div className={cn("flex min-h-0 flex-1", narrow ? "flex-col gap-3" : "flex-row")}>
        <nav
          aria-label={t("picker.providers")}
          className={cn(
            "flex shrink-0 flex-col",
            narrow ? "" : "w-40 overflow-y-auto border-border border-r bg-(--sheet-rail) p-1",
          )}
        >
          {narrow ? null : (
            <h3 className="px-2 pt-1 pb-1 text-caption font-medium text-muted">
              {t("picker.providers")}
            </h3>
          )}
          <ul
            className={cn("flex gap-1", narrow ? "flex-row overflow-x-auto pb-1" : "flex-col")}
            data-testid="picker-rail"
          >
            {rail.map((r) => (
              <RailItem
                key={r.connection.id}
                connection={r.connection}
                own={r.own}
                ready={r.ready}
                chosen={r.connection.id === chosen && query.trim() === ""}
                narrow={narrow}
                onChoose={() => {
                  setChosen(r.connection.id);
                  setQuery("");
                  setActiveKey(null);
                }}
                onSetUp={() => setUp(r.connection)}
              />
            ))}
          </ul>
        </nav>

        <div className={cn("flex min-h-0 min-w-0 flex-1 flex-col", narrow ? "gap-2" : "p-2")}>
          <Input
            ref={search}
            type="search"
            data-testid="picker-search"
            aria-label={t("picker.searchLabel")}
            placeholder={t("picker.search")}
            value={query}
            onChange={(e) => {
              setQuery(e.target.value);
              setActiveKey(null);
            }}
          />
          <div className="min-h-0 flex-1 overflow-y-auto pt-1" data-testid="picker-list">
            {sections.map((s) => (
              <section key={s.id} aria-labelledby={`picker-h-${s.id}`}>
                <SectionHeading id={`picker-h-${s.id}`}>{sectionTitle(s)}</SectionHeading>
                <ul className="flex flex-col">
                  {s.rows.map((r) => {
                    const connection = byId[r.connectionId];
                    if (!connection) return null;
                    return (
                      <ModelRowView
                        key={r.key}
                        row={r}
                        connection={connection}
                        current={isCurrent(bot, r.connectionId, r.model)}
                        active={active?.key === r.key}
                        showProvider={s.kind === "favorites"}
                        narrow={narrow}
                        onPick={() => pickRow(r)}
                        onActive={() => setActiveKey(r.key)}
                        onStar={() => void star(r)}
                      />
                    );
                  })}
                </ul>
              </section>
            ))}
            {query.trim() !== "" && sections.length === 0 ? (
              <p className="px-2 py-2 text-small text-muted">
                {t("picker.noMatch", { query: query.trim() })}
              </p>
            ) : null}
            {query.trim() === "" && chosenEntry?.loading && !chosenEntry.models ? (
              <p className="px-2 py-2 text-small text-muted" role="status">
                {t("picker.loading")}
              </p>
            ) : null}
            {query.trim() === "" && chosenEntry?.error && !chosenEntry.models ? (
              <div className="flex flex-col items-start gap-2 px-2 py-2 text-small text-muted">
                <p role="alert">{t("picker.couldNotLoad", { reason: chosenEntry.error })}</p>
                <Button onClick={() => load(chosen)}>{t("picker.retry")}</Button>
              </div>
            ) : null}
          </div>
        </div>

        <section
          aria-label={
            active ? t("picker.effortFor", { model: modelLabel(active.model) }) : t("picker.effort")
          }
          data-testid="picker-efforts"
          className={cn(
            "flex shrink-0 flex-col",
            narrow ? "" : "w-40 overflow-y-auto border-border border-l p-1",
          )}
        >
          <h3 className="px-2 pt-1 pb-1 text-caption font-medium text-muted">
            {t("picker.effort")}
          </h3>
          {efforts.length === 0 ? (
            <p className="px-2 text-caption text-faint">
              {t("picker.noEffort", { model: modelLabel(active?.model ?? null) })}
            </p>
          ) : (
            <ul className={cn("flex gap-1", narrow ? "flex-row overflow-x-auto pb-1" : "flex-col")}>
              {efforts.map((o, i) => {
                const checked = o.value === checkedEffort;
                const anyChecked = efforts.some((e) => e.value === checkedEffort);
                return (
                  <EffortItem
                    key={o.effort ?? "default"}
                    option={o}
                    checked={checked}
                    focusable={checked || (!anyChecked && i === 0)}
                    narrow={narrow}
                    onPick={() => active && pick(active, o.value)}
                  />
                );
              })}
            </ul>
          )}
        </section>
      </div>

      <footer
        className={cn(
          "flex flex-col gap-1 border-border border-t px-3 py-2",
          narrow ? "-mx-6 px-6" : "",
        )}
        data-testid="picker-footer"
      >
        {billingConnection ? (
          <BillingLabel
            billing={billingFor(billingConnection, active?.model ?? null)}
            provider={providerName(billingConnection)}
          />
        ) : null}
        {savedChoice ? (
          <p className="flex flex-wrap items-center gap-x-2 text-caption text-muted">
            <span>{t(`picker.savedChoice.${savedChoice}`)}</span>
            <button
              type="button"
              data-testid="picker-reset-choice"
              onClick={props.onResetChoice}
              className="rounded-control text-caption text-fg underline underline-offset-2 hover:bg-(--hover-wash) focus-visible:outline-2 focus-visible:outline-accent"
            >
              {t("picker.savedChoice.reset")}
            </button>
          </p>
        ) : null}
        {starError ? (
          <p role="alert" className="text-caption text-danger">
            {starError}
          </p>
        ) : null}
        <p className="flex flex-wrap justify-between gap-x-3 text-caption text-faint">
          <span>{t("picker.appliesNext")}</span>
          {narrow ? null : <span aria-hidden="true">{t("picker.keys")}</span>}
        </p>
      </footer>
    </div>
  );
}
