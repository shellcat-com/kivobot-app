import type { Connection, ModelInfo } from "@kivobot/contracts";
import { Button, cn, IconButton, Input, Skeleton, Switch } from "@kivobot/ui";
import { Star } from "lucide-react";
import { useState } from "react";
import { t } from "../../copy/en";
import { ModelTag } from "./BillingLabel";
import { filterModels, modelCounts, useModels } from "./models";
import { providerName } from "./status";

function ModelRow(props: {
  model: ModelInfo;
  onPrefs: (prefs: { favorite?: boolean; hidden?: boolean }) => void;
}) {
  const m = props.model;
  return (
    <li
      data-testid="model-row"
      data-model-id={m.id}
      className={cn("flex min-h-(--row-height) items-center gap-3 py-1", m.hidden && "opacity-60")}
    >
      <IconButton
        label={
          m.favorite
            ? t("connections.models.unstar", { model: m.label })
            : t("connections.models.star", { model: m.label })
        }
        aria-pressed={m.favorite}
        onClick={() => props.onPrefs({ favorite: !m.favorite })}
      >
        <Star
          className={cn("size-4", m.favorite ? "fill-current text-fg" : "text-muted")}
          strokeWidth={1.5}
          aria-hidden="true"
        />
      </IconButton>
      <div className="flex min-w-0 flex-1 flex-col">
        <div className="flex min-w-0 flex-wrap items-baseline gap-x-2">
          <span className="truncate text-body font-medium">{m.label}</span>
          <span className="truncate font-code text-code text-faint">{m.id}</span>
          {m.isDefault ? (
            <span className="text-caption text-muted">{t("connections.models.default")}</span>
          ) : null}
        </div>
        {m.tags.length > 0 ? (
          <div className="flex flex-wrap gap-1 pt-0.5">
            {m.tags.map((tag) => (
              <ModelTag key={tag} tag={tag} />
            ))}
          </div>
        ) : null}
      </div>
      <Switch
        checked={!m.hidden}
        aria-label={t("connections.models.show", { model: m.label })}
        onCheckedChange={(on) => props.onPrefs({ hidden: !on })}
      />
    </li>
  );
}

/** A provider's models: filter, counts, favourites first, a star and a switch per model. */
export function ProviderModels(props: { connection: Connection }) {
  const { connection } = props;
  const { models, loading, error, loaded, refresh, setPrefs } = useModels(connection.id);
  const [query, setQuery] = useState("");
  const [prefError, setPrefError] = useState<string | null>(null);
  const counts = modelCounts(models);
  const shown = filterModels(models, query);
  const favorites = shown.filter((m) => m.favorite);
  const rest = shown.filter((m) => !m.favorite);
  const hasFree = models.some((m) => m.tags.includes("free"));
  const onPrefs = (modelId: string) => (prefs: { favorite?: boolean; hidden?: boolean }) => {
    setPrefError(null);
    setPrefs(modelId, prefs).catch((e: unknown) =>
      setPrefError(
        t("connections.models.prefsFailed", { reason: e instanceof Error ? e.message : String(e) }),
      ),
    );
  };

  if (!loaded || (loading && models.length === 0)) {
    return (
      <div className="flex flex-col gap-2" aria-busy="true">
        <span className="text-small text-muted">{t("connections.models.loading")}</span>
        <Skeleton className="h-(--control-height)" />
        <Skeleton className="h-10" />
        <Skeleton className="h-10" />
      </div>
    );
  }
  if (error) {
    return (
      <div role="alert" className="flex items-center gap-2 text-small text-danger">
        <span className="flex-1">{t("connections.models.failed", { reason: error })}</span>
        <Button variant="text" onClick={() => void refresh()}>
          {t("connections.retry")}
        </Button>
      </div>
    );
  }
  if (models.length === 0) {
    return (
      <p className="text-small text-muted">
        {t("connections.models.none", { provider: providerName(connection) })}
      </p>
    );
  }

  const list = (title: string, items: ModelInfo[]) =>
    items.length === 0 ? null : (
      <div className="flex flex-col">
        <h4 className="pt-2 text-caption font-medium text-muted">{title}</h4>
        <ul className="flex flex-col">
          {items.map((m) => (
            <ModelRow key={m.id} model={m} onPrefs={onPrefs(m.id)} />
          ))}
        </ul>
      </div>
    );

  return (
    <div className="flex flex-col gap-2" data-testid="provider-models">
      {hasFree ? <p className="text-small text-muted">{t("connections.models.freeNote")}</p> : null}
      <div className="flex flex-wrap items-center gap-3">
        <Input
          type="search"
          value={query}
          onChange={(e) => setQuery(e.target.value)}
          placeholder={t("connections.models.filter")}
          aria-label={t("connections.models.filter")}
          className="w-auto! min-w-0 flex-1 basis-48"
        />
        <span className="text-small text-muted tabular-nums" aria-live="polite">
          {t(counts.favorites === 1 ? "connections.models.countOne" : "connections.models.count", {
            n: counts.total,
            favorites: counts.favorites,
          })}
        </span>
      </div>
      {prefError ? (
        <p role="alert" className="text-small text-danger">
          {prefError}
        </p>
      ) : null}
      {shown.length === 0 ? (
        <p className="py-2 text-small text-muted">{t("connections.models.noMatch")}</p>
      ) : (
        <>
          {list(t("connections.models.favorites"), favorites)}
          {list(t("connections.models.all"), rest)}
        </>
      )}
    </div>
  );
}
