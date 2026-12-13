import type { ModelInfo } from "@kivobot/contracts";
import { useCallback, useEffect } from "react";
import { create } from "zustand";
import { call } from "../../client/rpc";
import { RequestError } from "../../client/socket";

// A provider's models, kept per connection on this page, with the user's favourites and
// hidden models (master plan 8.7). The chat's model picker (T08) reads the same
// `connections.models` answer and puts favourites first and leaves hidden ones out.

export function modelCounts(models: ModelInfo[]): { total: number; favorites: number } {
  return { total: models.length, favorites: models.filter((m) => m.favorite).length };
}

export function filterModels(models: ModelInfo[], query: string): ModelInfo[] {
  const q = query.trim().toLowerCase();
  if (!q) return models;
  return models.filter(
    (m) =>
      m.label.toLowerCase().includes(q) ||
      m.id.toLowerCase().includes(q) ||
      m.tags.some((tag) => tag.includes(q)),
  );
}

interface Entry {
  models: ModelInfo[];
  loading: boolean;
  error: string | null;
  loaded: boolean;
}

const EMPTY: Entry = { models: [], loading: false, error: null, loaded: false };

const useModelStore = create<Record<string, Entry>>()(() => ({}));

function patch(id: string, next: Partial<Entry>): void {
  useModelStore.setState((s) => ({ [id]: { ...(s[id] ?? EMPTY), ...next } }));
}

function reason(error: unknown): string {
  return error instanceof RequestError ? error.error.code : String(error);
}

/** Loads a provider's models into the page's cache and returns them ([] on failure). */
export async function loadModels(connectionId: string, refresh = false): Promise<ModelInfo[]> {
  patch(connectionId, { loading: true, error: null });
  try {
    const { models } = await call("connections.models", { connectionId, refresh });
    patch(connectionId, { models, loading: false, loaded: true });
    return models;
  } catch (error) {
    patch(connectionId, { loading: false, error: reason(error), loaded: true });
    return [];
  }
}

/**
 * One provider's models. Loads once per page, then on `refresh()`. `setPrefs` stars or
 * switches off a model and every view of that provider's models updates.
 */
export function useModels(connectionId: string | null) {
  const entry = useModelStore((s) => (connectionId === null ? EMPTY : (s[connectionId] ?? EMPTY)));
  const needsLoad = connectionId !== null && !entry.loaded && !entry.loading;
  useEffect(() => {
    if (needsLoad && connectionId !== null) void loadModels(connectionId);
  }, [needsLoad, connectionId]);

  const setPrefs = useCallback(
    async (modelId: string, prefs: { favorite?: boolean; hidden?: boolean }) => {
      if (connectionId === null) return;
      const before = useModelStore.getState()[connectionId]?.models ?? [];
      // Show the change at once; put it back if the daemon refuses.
      patch(connectionId, {
        models: before.map((m) => (m.id === modelId ? { ...m, ...prefs } : m)),
      });
      try {
        const { models } = await call("connections.setModelPrefs", {
          connectionId,
          modelId,
          ...prefs,
        });
        patch(connectionId, { models, error: null });
      } catch (error) {
        patch(connectionId, { models: before });
        throw error;
      }
    },
    [connectionId],
  );

  return {
    ...entry,
    refresh: () => (connectionId === null ? Promise.resolve([]) : loadModels(connectionId, true)),
    setPrefs,
  };
}

/** For tests. */
export function resetModelCache(): void {
  useModelStore.setState({}, true);
}
