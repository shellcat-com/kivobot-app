import type { QuestionRecord, QuestionsRepo } from "@kivobot/core/ports";
import { asc, eq, inArray } from "drizzle-orm";
import { fromJson, fromJsonOrNull, toIso, toJson, toJsonOrNull, toMs } from "../convert";
import type { Db } from "../db";
import { questions } from "../schema";

type Row = typeof questions.$inferSelect;

function toRow(q: QuestionRecord): Row {
  return {
    id: q.id,
    botId: q.botId,
    runId: q.runId,
    itemId: q.itemId,
    questions: toJson(q.questions),
    status: q.status,
    answers: toJsonOrNull(q.answers),
    helperLabel: q.helperLabel,
    answeredBy: q.answeredBy,
    requestId: q.requestId,
    createdAt: toMs(q.createdAt),
    groupId: q.groupId ?? null,
    answeredAt: toMs(q.answeredAt),
  };
}

function fromRow(r: Row): QuestionRecord {
  return {
    id: r.id,
    botId: r.botId,
    runId: r.runId,
    itemId: r.itemId,
    questions: fromJson(r.questions),
    status: r.status as QuestionRecord["status"],
    answers: fromJsonOrNull(r.answers),
    helperLabel: r.helperLabel,
    answeredBy: r.answeredBy as QuestionRecord["answeredBy"],
    requestId: r.requestId,
    createdAt: toIso(r.createdAt),
    answeredAt: toIso(r.answeredAt),
    ...(r.groupId === null ? {} : { groupId: r.groupId }),
  };
}

export function questionsRepo(db: Db): QuestionsRepo {
  return {
    get(id) {
      const row = db.select().from(questions).where(eq(questions.id, id)).get();
      return row ? fromRow(row) : null;
    },
    insert(question) {
      db.insert(questions).values(toRow(question)).run();
    },
    update(question) {
      const { id, ...rest } = toRow(question);
      db.update(questions).set(rest).where(eq(questions.id, id)).run();
    },
    listByStatus(statuses) {
      if (statuses.length === 0) return [];
      return db
        .select()
        .from(questions)
        .where(inArray(questions.status, [...statuses]))
        .orderBy(asc(questions.createdAt), asc(questions.id))
        .all()
        .map(fromRow);
    },
    listForRun(runId) {
      return db
        .select()
        .from(questions)
        .where(eq(questions.runId, runId))
        .orderBy(asc(questions.createdAt), asc(questions.id))
        .all()
        .map(fromRow);
    },
  };
}
