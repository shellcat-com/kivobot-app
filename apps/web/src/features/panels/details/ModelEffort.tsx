import type { Bot, ModelInfo } from "@kivobot/contracts";
import { Select, Skeleton } from "@kivobot/ui";
import { useEffect, useState } from "react";
import { t } from "../../../copy/en";
import { useBots, useConnections } from "../../../hooks";
import { effortFor, pickerModels } from "../../chat/composer/models";
import { reasonOf } from "../logic/words";
import { InlineError, SaveLine, useSave } from "../parts";

/** Radix Select needs a non-empty value for "Default". */
export const DEFAULT_VALUE = "__default";

function effortWord(effort: string): string {
  const known = t(`chat.model.efforts.${effort}` as never);
  return known.startsWith("chat.") ? effort : known;
}

/** The effort levels to offer for a model choice. Default means the provider's default model. */
export function effortsFor(models: ModelInfo[], model: string | null): string[] {
  if (model === null) return models.find((m) => m.isDefault)?.efforts ?? [];
  return models.find((m) => m.id === model)?.efforts ?? [];
}

/**
 * The bot's model and effort (J7). The same values the chat's picker shows: a change here
 * shows there at once and becomes the bot's default.
 */
export function ModelEffort(props: { bot: Bot; disabled: boolean }) {
  const { bot } = props;
  const { models: loadModels } = useConnections();
  const { update } = useBots();
  const { save, run, retry } = useSave();
  const [load, setLoad] = useState<
    | { state: "loading" }
    | { state: "error"; reason: string }
    | { state: "ready"; models: ModelInfo[] }
  >({ state: "loading" });
  const [tick, setTick] = useState(0);

  // `loadModels` is a new function on each render, so it is left out of the deps.
  // biome-ignore lint/correctness/useExhaustiveDependencies: reload on provider change or Retry.
  useEffect(() => {
    let cancelled = false;
    void tick;
    setLoad({ state: "loading" });
    loadModels(bot.connectionId)
      .then((r) => {
        if (!cancelled) setLoad({ state: "ready", models: pickerModels(r.models) });
      })
      .catch((e: unknown) => {
        if (!cancelled) setLoad({ state: "error", reason: reasonOf(e) });
      });
    return () => {
      cancelled = true;
    };
  }, [bot.connectionId, tick]);

  if (load.state === "loading") {
    return (
      <div className="flex flex-col gap-2" aria-busy="true">
        <span className="sr-only" role="status">
          {t("panels.details.loadingModels")}
        </span>
        <Skeleton className="h-(--control-height) rounded-control" />
        <Skeleton className="h-(--control-height) rounded-control" />
      </div>
    );
  }
  if (load.state === "error") {
    return (
      <InlineError
        text={t("panels.details.modelsFailed", { reason: load.reason })}
        onRetry={() => setTick((n) => n + 1)}
      />
    );
  }

  const models = load.models;
  if (models.length === 0) {
    return (
      <p className="text-small text-muted">{t("panels.details.noModels", { name: bot.name })}</p>
    );
  }
  const modelOptions = [
    { value: DEFAULT_VALUE, label: t("panels.details.defaultModel") },
    ...models.map((m) => ({ value: m.id, label: m.label })),
  ];
  // A model the bot uses that the list no longer shows is kept as a choice.
  if (bot.model !== null && !models.some((m) => m.id === bot.model)) {
    modelOptions.push({ value: bot.model, label: bot.model });
  }
  const efforts = effortsFor(models, bot.model);
  const effortOptions = [
    { value: DEFAULT_VALUE, label: t("panels.details.defaultEffort") },
    ...efforts.map((e) => ({ value: e, label: effortWord(e) })),
  ];

  const pickModel = (value: string) => {
    const model = value === DEFAULT_VALUE ? null : value;
    if (model === bot.model) return;
    const info =
      model === null
        ? (models.find((m) => m.isDefault) ?? null)
        : (models.find((m) => m.id === model) ?? null);
    void run(() => update({ id: bot.id, model, effort: effortFor(info, bot.effort) }));
  };
  const pickEffort = (value: string) => {
    const effort = value === DEFAULT_VALUE ? null : value;
    if (effort === bot.effort) return;
    void run(() => update({ id: bot.id, effort }));
  };

  return (
    <div className="flex flex-col gap-2">
      <div className="grid grid-cols-[auto_1fr] items-center gap-x-3 gap-y-2">
        <span className="text-small text-muted" id={`model-${bot.id}`}>
          {t("panels.details.model")}
        </span>
        <Select
          aria-label={t("panels.details.model")}
          value={bot.model ?? DEFAULT_VALUE}
          options={modelOptions}
          onValueChange={pickModel}
          disabled={props.disabled}
          className="w-full min-w-0!"
        />
        <span className="text-small text-muted">{t("panels.details.effort")}</span>
        <Select
          aria-label={t("panels.details.effort")}
          value={bot.effort ?? DEFAULT_VALUE}
          options={effortOptions}
          onValueChange={pickEffort}
          disabled={props.disabled || efforts.length === 0}
          className="w-full min-w-0!"
        />
      </div>
      <p className="text-small text-muted">{t("panels.details.modelHelp")}</p>
      <SaveLine save={save} onRetry={retry} />
    </div>
  );
}
