import type { Item } from "@kivobot/contracts";
import { type Source, sourcesOf } from "./extract";

// The sources of a run from the page's items, kept until the items change, so a store
// selector gets the same array back and the row does not redraw for nothing.

const NONE: Source[] = [];

interface Index {
  byRun: Map<string, Item[]>;
  sources: Map<string, Source[]>;
}

const cache = new WeakMap<Record<string, Item>, Index>();

function indexOf(items: Record<string, Item>): Index {
  let index = cache.get(items);
  if (!index) {
    const byRun = new Map<string, Item[]>();
    for (const item of Object.values(items)) {
      if (item.runId === null || item.fromHelper) continue;
      const list = byRun.get(item.runId);
      if (list) list.push(item);
      else byRun.set(item.runId, [item]);
    }
    // Item ids are ULIDs, so they sort in the order the items were made.
    for (const list of byRun.values())
      list.sort((a, b) => (a.id < b.id ? -1 : a.id > b.id ? 1 : 0));
    index = { byRun, sources: new Map() };
    cache.set(items, index);
  }
  return index;
}

/** The last answer for each run, so an unchanged list keeps its identity as items stream in. */
const previous = new Map<string, Source[]>();

const same = (a: Source[], b: Source[]) =>
  a.length === b.length && a.every((s, i) => s.url === b[i]?.url && s.title === b[i]?.title);

/** The run's sources, the same array while they do not change. Empty when it has none. */
export function selectSources(items: Record<string, Item>, runId: string | null): Source[] {
  if (runId === null) return NONE;
  const index = indexOf(items);
  let sources = index.sources.get(runId);
  if (!sources) {
    const found = sourcesOf(index.byRun.get(runId) ?? []);
    const before = previous.get(runId);
    sources = found.length === 0 ? NONE : before && same(before, found) ? before : found;
    previous.set(runId, sources);
    index.sources.set(runId, sources);
  }
  return sources;
}
