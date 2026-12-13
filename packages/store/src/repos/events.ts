import type { Database } from "bun:sqlite";
import type { AppEvent } from "@kivobot/contracts";
import type { EventsRepo } from "@kivobot/core/ports";
import { asc, gt, lte, sql } from "drizzle-orm";
import { fromJson, toIso, toJson, toMs } from "../convert";
import type { Db } from "../db";
import { events } from "../schema";

export function eventsRepo(db: Db, sqlite: Database): EventsRepo {
  const lastSeqQuery = sqlite.query<{ seq: number }, []>(
    "SELECT seq FROM sqlite_sequence WHERE name = 'events'",
  );
  return {
    append(event, at) {
      const row = db
        .insert(events)
        .values({ type: event.type, payload: toJson(event), at: toMs(at) })
        .returning({ seq: events.seq })
        .get();
      return row.seq;
    },
    lastSeq() {
      // sqlite_sequence keeps the highest seq ever handed out, even after a trim.
      return lastSeqQuery.get()?.seq ?? 0;
    },
    firstSeq() {
      const row = db
        .select({ seq: sql<number | null>`min(${events.seq})` })
        .from(events)
        .get();
      return row?.seq ?? null;
    },
    since(afterSeq, limit) {
      return db
        .select()
        .from(events)
        .where(gt(events.seq, afterSeq))
        .orderBy(asc(events.seq))
        .limit(limit)
        .all()
        .map((r) => ({ seq: r.seq, event: fromJson<AppEvent>(r.payload), at: toIso(r.at) }));
    },
    trim(keep) {
      const max = db
        .select({ seq: sql<number | null>`max(${events.seq})` })
        .from(events)
        .get()?.seq;
      if (max == null) return 0;
      const deleted = db
        .delete(events)
        .where(lte(events.seq, max - keep))
        .returning({ seq: events.seq })
        .all();
      return deleted.length;
    },
  };
}
