import type { Bot, Connection, ModelInfo } from "@kivobot/contracts";
import { Button, cn, Dialog, IconButton, Input, Popover } from "@kivobot/ui";
import { SearchCheck, Star } from "lucide-react";
import { type KeyboardEvent, useEffect, useMemo, useState } from "react";
import { call } from "../../client/rpc";
import { t } from "../../copy/en";
import { useBot, useConnections } from "../../hooks";
import type { MessageActionProps } from "../chat";
import { BillingLabel } from "../connections";
import { useWidthClass } from "../shell";
import { openHelpersDetails, openProviders } from "./nav";
import { ModelTags } from "./parts";
import { helperName, type OpinionProvider, opinionProviders, providerName } from "./words";

// "Check with another model" on a bot message (master plan 4.20 and 8.12): a short list of
// ready providers with their favourite and default models, the bot's own model marked, and a
// search field for the rest. Choosing one starts a review helper with `helpers.review`.
// A popover beside the message; a bottom sheet below 840 px.

interface ModelsEntry {
  models: ModelInfo[];
  loading: boolean;
  error: string | null;
}

/**
 * Each usable provider's models, read each time the list opens, so a favourite starred in
 * Providers a moment ago shows here. The daemon keeps the lists for 5 minutes.
 */
function useProviderModels(connections: Connection[]): Record<string, ModelsEntry> {
  const [state, setState] = useState<Record<string, ModelsEntry>>({});
  const ids = connections.map((c) => c.id).join(",");
  useEffect(() => {
    let cancelled = false;
    const put = (id: string, next: Partial<ModelsEntry>) =>
      setState((s) => ({
        ...s,
        [id]: { models: s[id]?.models ?? [], loading: false, error: null, ...next },
      }));
    for (const id of ids.split(",").filter(Boolean)) {
      put(id, { loading: true });
      call("connections.models", { connectionId: id })
        .then((r) => {
          if (!cancelled) put(id, { models: r.models });
        })
        .catch((e: unknown) => {
          if (!cancelled) put(id, { error: e instanceof Error ? e.message : String(e) });
        });
    }
    return () => {
      cancelled = true;
    };
  }, [ids]);
  return state;
}

/** Moves focus between the options with the arrow keys, and from the search to the list. */
function onListKey(event: KeyboardEvent<HTMLElement>) {
  if (event.key !== "ArrowDown" && event.key !== "ArrowUp") return;
  const root = event.currentTarget.closest<HTMLElement>("[data-opinion-root]");
  if (!root) return;
  const options = [...root.querySelectorAll<HTMLElement>("[data-opinion-option]")];
  if (options.length === 0) return;
  event.preventDefault();
  const at = options.indexOf(document.activeElement as HTMLElement);
  const next =
    event.key === "ArrowDown"
      ? options[Math.min(options.length - 1, at + 1)]
      : at <= 0
        ? root.querySelector<HTMLElement>("[data-opinion-search]")
        : options[at - 1];
  next?.focus();
}

function OptionRow(props: {
  model: ModelInfo;
  yours: boolean;
  botName: string;
  busy: boolean;
  onPick: () => void;
}) {
  const { model } = props;
  return (
    <li>
      <button
        type="button"
        data-opinion-option
        data-testid="opinion-option"
        data-model={model.id}
        disabled={props.busy}
        onClick={props.onPick}
        className="flex min-h-8 w-full items-center gap-2 rounded-control px-2 py-1 text-left text-body hover:bg-surface-3 focus-visible:outline-2 focus-visible:outline-accent disabled:opacity-50 touch:min-h-11"
      >
        <span className="flex min-w-0 flex-1 flex-wrap items-center gap-x-2 gap-y-1">
          <span className="truncate">{model.label}</span>
          {model.favorite ? (
            <Star
              className="size-3.5 shrink-0 text-muted"
              strokeWidth={1.5}
              aria-label={t("helpers.secondOpinion.favoriteTag")}
            />
          ) : null}
          <ModelTags tags={model.tags} />
          {props.yours ? (
            <span className="text-caption text-muted">
              {t("helpers.secondOpinion.yours", { bot: props.botName })}
            </span>
          ) : null}
        </span>
        {model.isDefault ? (
          <span className="shrink-0 text-caption text-muted">
            {t("helpers.secondOpinion.defaultTag")}
          </span>
        ) : null}
      </button>
    </li>
  );
}

function ProviderGroup(props: {
  group: OpinionProvider;
  botName: string;
  busy: string | null;
  onPick: (connection: Connection, model: ModelInfo) => void;
}) {
  const { group } = props;
  const name = providerName(group.connection);
  return (
    <li
      className="flex flex-col gap-1"
      data-testid="opinion-provider"
      data-connection={group.connection.id}
    >
      <div className="flex flex-col gap-0.5 px-2 pt-1">
        <span className="text-caption font-medium text-muted">{name}</span>
        {group.connection.billing === "api_key" ? (
          <BillingLabel billing={group.connection.billing} provider={name} />
        ) : null}
      </div>
      {group.loading ? (
        <p className="px-2 text-small text-muted">{t("helpers.secondOpinion.loadingModels")}</p>
      ) : group.error && group.models.length === 0 ? (
        <p className="px-2 text-small text-danger">
          {t("helpers.secondOpinion.modelsError", { reason: group.error })}
        </p>
      ) : (
        <ul className="flex flex-col" aria-label={name}>
          {group.models.map((m) => (
            <OptionRow
              key={m.model.id}
              model={m.model}
              yours={m.yours}
              botName={props.botName}
              busy={props.busy !== null}
              onPick={() => props.onPick(group.connection, m.model)}
            />
          ))}
        </ul>
      )}
      {group.more > 0 ? (
        <p className="px-2 text-caption text-muted">
          {t("helpers.secondOpinion.moreModels", { n: group.more })}
        </p>
      ) : null}
    </li>
  );
}

/** The list itself, shared by the popover and the sheet. */
export function SecondOpinionList(props: { bot: Bot; itemId: string; onStarted: () => void }) {
  const { bot } = props;
  const { ready } = useConnections();
  const [query, setQuery] = useState("");
  const [busy, setBusy] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const usable = useMemo(
    () =>
      ready.filter(
        (c) => bot.helperConnectionIds === null || bot.helperConnectionIds.includes(c.id),
      ),
    [ready, bot.helperConnectionIds],
  );
  const models = useProviderModels(usable);
  const groups = opinionProviders({
    connections: usable,
    allowed: bot.helperConnectionIds,
    models,
    bot: { connectionId: bot.connectionId, model: bot.model },
    query,
  });

  if (!bot.helpersAllowed) {
    return (
      <div className="flex flex-col gap-3" data-testid="opinion-helpers-off">
        <p className="text-small">{t("helpers.secondOpinion.helpersOff", { bot: bot.name })}</p>
        <Button className="self-start" onClick={() => openHelpersDetails(bot.id)}>
          {t("helpers.secondOpinion.openDetails")}
        </Button>
      </div>
    );
  }
  if (usable.length === 0 && ready.length > 0) {
    // Providers are ready, but this bot's helper settings leave every one of them out.
    return (
      <div className="flex flex-col gap-3" data-testid="opinion-all-excluded">
        <p className="text-small">{t("helpers.secondOpinion.allExcluded", { bot: bot.name })}</p>
        <Button className="self-start" onClick={() => openHelpersDetails(bot.id)}>
          {t("helpers.secondOpinion.openDetails")}
        </Button>
      </div>
    );
  }
  if (usable.length === 0) {
    return (
      <div className="flex flex-col gap-3">
        <p className="text-small">{t("helpers.secondOpinion.noProviders")}</p>
        <Button className="self-start" onClick={() => openProviders(null)}>
          {t("helpers.secondOpinion.openProviders")}
        </Button>
      </div>
    );
  }

  const pick = async (connection: Connection, model: ModelInfo) => {
    setBusy(model.id);
    setError(null);
    try {
      await call("helpers.review", {
        itemId: props.itemId,
        connectionId: connection.id,
        model: model.id,
      });
      props.onStarted();
    } catch (e) {
      setError(
        t("helpers.secondOpinion.couldNotStart", {
          reason: e instanceof Error ? e.message : String(e),
        }),
      );
    } finally {
      setBusy(null);
    }
  };
  const busyModel = groups.flatMap((g) => g.models).find((m) => m.model.id === busy);

  return (
    // biome-ignore lint/a11y/noStaticElementInteractions: arrow keys move between the options inside.
    <div className="flex min-h-0 flex-col gap-3" data-opinion-root onKeyDown={onListKey}>
      <p className="text-small text-muted">{t("helpers.secondOpinion.help")}</p>
      <Input
        data-opinion-search
        data-testid="opinion-search"
        type="search"
        aria-label={t("helpers.secondOpinion.searchLabel")}
        placeholder={t("helpers.secondOpinion.search")}
        value={query}
        onChange={(e) => setQuery(e.target.value)}
      />
      {groups.length === 0 ? (
        <p className="text-small text-muted">{t("helpers.secondOpinion.noMatch")}</p>
      ) : (
        <ul
          className="flex min-h-0 flex-col gap-2 overflow-y-auto"
          aria-label={t("helpers.secondOpinion.listLabel")}
          data-testid="opinion-list"
        >
          {groups.map((g) => (
            <ProviderGroup
              key={g.connection.id}
              group={g}
              botName={bot.name}
              busy={busy}
              onPick={(c, m) => void pick(c, m)}
            />
          ))}
        </ul>
      )}
      {busyModel ? (
        <p role="status" className="text-small text-muted">
          {t("helpers.secondOpinion.starting", {
            model: helperName(
              providerName(
                usable.find((c) => c.id === busyModel.connectionId) ?? {
                  displayName: null,
                  label: "",
                },
              ),
              busyModel.model.label,
            ),
          })}
        </p>
      ) : null}
      {error ? (
        <p role="alert" className="text-small text-danger">
          {error}
        </p>
      ) : null}
    </div>
  );
}

/** The action button on a bot message, and what it opens. */
export function SecondOpinionAction({ item, context }: MessageActionProps) {
  const bot = useBot(context.botId);
  const width = useWidthClass();
  const [open, setOpen] = useState(false);
  if (!bot) return null;
  const label = t("helpers.secondOpinion.action");
  const button = (
    <IconButton
      label={label}
      data-testid="second-opinion"
      data-second-opinion-for={item.id}
      onClick={width === "narrow" ? () => setOpen(true) : undefined}
    >
      <SearchCheck className="size-4" strokeWidth={1.5} aria-hidden="true" />
    </IconButton>
  );
  const list = <SecondOpinionList bot={bot} itemId={item.id} onStarted={() => setOpen(false)} />;

  if (width === "narrow") {
    return (
      <>
        {button}
        <Dialog
          open={open}
          onOpenChange={setOpen}
          title={t("helpers.secondOpinion.title")}
          closeLabel={t("helpers.secondOpinion.close")}
          className={cn(
            // A bottom sheet on a phone (DESIGN.md: a sheet is a dialog's form on a phone).
            "top-auto! bottom-0! left-0! max-h-(--sheet-max-height)! w-full! translate-x-0! translate-y-0! rounded-t-sheet rounded-b-none! pb-[max(var(--space-6),env(safe-area-inset-bottom))]",
          )}
        >
          <div data-testid="opinion-sheet" className="flex min-h-0 flex-col">
            {list}
          </div>
        </Dialog>
      </>
    );
  }
  return (
    <Popover
      open={open}
      onOpenChange={setOpen}
      side="bottom"
      align="start"
      label={t("helpers.secondOpinion.title")}
      className="flex max-h-(--list-max-height) w-80 flex-col"
      trigger={button}
    >
      <div data-testid="opinion-popover" className="flex min-h-0 flex-col gap-2">
        <h2 className="text-section font-semibold">{t("helpers.secondOpinion.title")}</h2>
        {list}
      </div>
    </Popover>
  );
}
