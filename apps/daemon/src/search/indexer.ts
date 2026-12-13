import type { Logger } from "@kivobot/core/ports";
import type { Store } from "@kivobot/store";

// Builds the search index for chat rows written before it existed (T38), in the background:
// one batch, then a pause so requests and runs go first, until done. New rows never wait for
// this; the database's triggers index them as they are written. Progress goes to the log and
// to `search.query`, which says how far the build has come.

export interface SearchIndexer {
  stop(): void;
}

export interface IndexerOptions {
  /** Rows per batch. */
  batch?: number;
  /** The pause between batches, in milliseconds. */
  pauseMs?: number;
  /** After an error, the next try waits this long. */
  retryMs?: number;
}

/** A progress line in the log at most this often, in rows. */
const LOG_EVERY = 10_000;

export function startSearchIndexer(
  store: Store,
  log: Logger,
  options: IndexerOptions = {},
): SearchIndexer {
  const batch = options.batch ?? 2_000;
  const pauseMs = options.pauseMs ?? 10;
  const retryMs = options.retryMs ?? 30_000;
  const first = store.search.progress();
  if (first === null) return { stop() {} };

  log.info("search.index_started", { total: first.total, done: first.done });
  const started = Date.now();
  let logged = first.done;
  let timer: ReturnType<typeof setTimeout> | null = null;
  let stopped = false;

  const step = () => {
    timer = null;
    if (stopped) return;
    let wait = pauseMs;
    try {
      const progress = store.search.buildStep(batch);
      if (progress === null) {
        log.info("search.index_built", { total: first.total, ms: Date.now() - started });
        return;
      }
      if (progress.done - logged >= LOG_EVERY) {
        logged = progress.done;
        log.info("search.index_progress", { done: progress.done, total: progress.total });
      }
    } catch (error) {
      log.warn("search.index_failed", {
        message: error instanceof Error ? error.message : String(error),
      });
      wait = retryMs;
    }
    timer = setTimeout(step, wait);
    timer.unref?.();
  };

  timer = setTimeout(step, 0);
  timer.unref?.();
  return {
    stop() {
      stopped = true;
      if (timer !== null) clearTimeout(timer);
      timer = null;
    },
  };
}
