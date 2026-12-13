import type { BillingKind, Bot, Connection, ModelInfo, ModelTag } from "@kivobot/contracts";

// The model picker's lists (T33), kept free of React so they can be tested on their own.
// The rail lists every provider, the bot's own first. The middle lists the favourites of every
// ready provider (numbered for Cmd+1 to Cmd+9), then the models of the provider chosen in the
// rail. A search looks through the models of every ready provider.

/** Favourites past the ninth have no shortcut. */
export const SHORTCUTS = 9;

export interface RailEntry {
  connection: Connection;
  /** The bot runs on it. */
  own: boolean;
  /** Ready to use. Others are greyed out with "Set up". */
  ready: boolean;
}

/** One row of the middle list. `model` is null for "Default model" on a provider without a list. */
export interface ModelRow {
  key: string;
  connectionId: string;
  model: ModelInfo | null;
  /** 1 to 9 for the first nine favourites. */
  shortcut: number | null;
}

export interface ModelSection {
  id: string;
  /** A provider's name, or null for the favourites, whose heading is fixed copy. */
  connectionId: string | null;
  kind: "favorites" | "models" | "search";
  rows: ModelRow[];
}

/** Every provider, the bot's own first, then the steady provider order. */
export function railEntries(
  bot: Pick<Bot, "connectionId">,
  connections: readonly Connection[],
  isReady: (c: Connection) => boolean,
  order: (a: Connection, b: Connection) => number,
): RailEntry[] {
  return [...connections]
    .sort((a, b) => {
      if (a.id === bot.connectionId) return -1;
      if (b.id === bot.connectionId) return 1;
      return order(a, b);
    })
    .map((connection) => ({
      connection,
      own: connection.id === bot.connectionId,
      ready: isReady(connection),
    }));
}

/** The models the picker shows for one provider: the hidden ones left out, in its order. */
export function visibleModels(models: readonly ModelInfo[] | undefined): ModelInfo[] {
  return (models ?? []).filter((m) => !m.hidden);
}

function row(connectionId: string, model: ModelInfo | null, prefix: string): ModelRow {
  return {
    key: `${prefix}:${connectionId}:${model?.id ?? ""}`,
    connectionId,
    model,
    shortcut: null,
  };
}

/** The favourites of every ready provider, in rail order, the first nine numbered. */
export function favoriteRows(
  rail: readonly RailEntry[],
  models: Record<string, ModelInfo[] | undefined>,
): ModelRow[] {
  const rows = rail
    .filter((r) => r.ready)
    .flatMap((r) =>
      visibleModels(models[r.connection.id])
        .filter((m) => m.favorite)
        .map((m) => row(r.connection.id, m, "fav")),
    );
  return rows.map((r, i) => ({ ...r, shortcut: i < SHORTCUTS ? i + 1 : null }));
}

/** A provider's models. A provider that publishes no list has one row: its default model. */
export function providerRows(connectionId: string, models: ModelInfo[] | undefined): ModelRow[] {
  const shown = visibleModels(models);
  if (models !== undefined && shown.length === 0) return [row(connectionId, null, "m")];
  return shown.map((m) => row(connectionId, m, "m"));
}

function matches(model: ModelInfo, words: string[]): boolean {
  const hay = `${model.id} ${model.label}`.toLowerCase();
  return words.every((w) => hay.includes(w));
}

/**
 * The middle column's sections. With a query, the matches of every ready provider, one section
 * per provider. Without, the favourites, then the chosen provider's models.
 */
export function modelSections(input: {
  rail: readonly RailEntry[];
  models: Record<string, ModelInfo[] | undefined>;
  chosen: string;
  query: string;
}): ModelSection[] {
  const words = input.query.toLowerCase().split(/\s+/).filter(Boolean);
  if (words.length > 0) {
    return input.rail
      .filter((r) => r.ready)
      .map((r) => ({
        id: `search:${r.connection.id}`,
        connectionId: r.connection.id,
        kind: "search" as const,
        rows: visibleModels(input.models[r.connection.id])
          .filter((m) => matches(m, words))
          .map((m) => row(r.connection.id, m, "s")),
      }))
      .filter((s) => s.rows.length > 0);
  }
  const sections: ModelSection[] = [];
  const favorites = favoriteRows(input.rail, input.models);
  if (favorites.length > 0) {
    sections.push({ id: "favorites", connectionId: null, kind: "favorites", rows: favorites });
  }
  const chosen = input.rail.find((r) => r.connection.id === input.chosen && r.ready);
  if (chosen) {
    sections.push({
      id: `models:${chosen.connection.id}`,
      connectionId: chosen.connection.id,
      kind: "models",
      rows: providerRows(chosen.connection.id, input.models[chosen.connection.id]),
    });
  }
  return sections;
}

/** The rows in keyboard order. */
export function flatRows(sections: readonly ModelSection[]): ModelRow[] {
  return sections.flatMap((s) => s.rows);
}

/**
 * The bot uses this row's model. A bot with no model set uses its provider's default, so the
 * row marked Default is the current one then.
 */
export function isCurrent(
  bot: Pick<Bot, "connectionId" | "model">,
  connectionId: string,
  model: ModelInfo | null,
): boolean {
  if (connectionId !== bot.connectionId) return false;
  if (model === null) return bot.model === null;
  return bot.model === null ? model.isDefault : bot.model === model.id;
}

/** The model id to save for a row: null for the provider's default, which follows it. */
export function savedModel(model: ModelInfo | null): string | null {
  return model === null || model.isDefault ? null : model.id;
}

export interface EffortOption {
  /** What is saved: null means the model's default effort. */
  value: string | null;
  /** The level's name, or null for a "Default" row whose level the provider does not say. */
  effort: string | null;
  isDefault: boolean;
}

/**
 * The effort column for a model: its levels, the default one marked. Choosing the default
 * saves null, so the bot follows the model's default. A model whose default level is not
 * known gets a "Default" row first.
 */
export function effortOptions(model: ModelInfo | null): EffortOption[] {
  if (!model || model.efforts.length === 0) return [];
  const known = model.defaultEffort !== null && model.efforts.includes(model.defaultEffort);
  const levels = model.efforts.map((effort) => {
    const isDefault = known && effort === model.defaultEffort;
    return { value: isDefault ? null : effort, effort, isDefault };
  });
  return known ? levels : [{ value: null, effort: null, isDefault: true }, ...levels];
}

/** The effort that is checked: the bot's own for its current model, the default otherwise. */
export function currentEffort(
  bot: Pick<Bot, "connectionId" | "model" | "effort">,
  connectionId: string,
  model: ModelInfo | null,
): string | null {
  if (!isCurrent(bot, connectionId, model) || !model) return null;
  if (bot.effort === null || bot.effort === model.defaultEffort) return null;
  return model.efforts.includes(bot.effort) ? bot.effort : null;
}

/** How a model is paid for: its own Free or Local tag, or its provider's billing. */
export function billingFor(connection: Connection, model: ModelInfo | null): BillingKind {
  if (model?.tags.includes("free")) return "free";
  if (model?.tags.includes("local")) return "local";
  return connection.billing;
}

/**
 * The tags a row shows. The billing is said once at the bottom, so Plan and Paid never show
 * on a row; Free and Local show only on a provider whose billing differs, such as OpenCode.
 */
export function rowTags(connection: Connection, model: ModelInfo): ModelTag[] {
  return model.tags.filter((tag) => {
    if (tag === "plan" || tag === "paid") return false;
    if (tag === "free" || tag === "local") return connection.billing !== tag;
    return true;
  });
}
