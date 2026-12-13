import type { GroupRecord, GroupsRepo } from "@kivobot/core/ports";
import { asc, eq } from "drizzle-orm";
import { fromJson, toIso, toJson, toMs } from "../convert";
import type { Db } from "../db";
import { approvals, groups, questions, runs } from "../schema";

// Group chats (M2, T41).

type Row = typeof groups.$inferSelect;

function toRow(g: GroupRecord): Row {
  return {
    id: g.id,
    name: g.name,
    memberIds: toJson(g.memberIds),
    leadId: g.leadId,
    snoozedUntil: toMs(g.snoozedUntil),
    paused: g.paused,
    statusPreview: g.preview,
    statusUnread: g.unread,
    knownMembers: toJson(g.knownMembers),
    createdAt: toMs(g.createdAt),
    updatedAt: toMs(g.updatedAt),
    lastActivityAt: toMs(g.lastActivityAt),
  };
}

function fromRow(r: Row): GroupRecord {
  return {
    id: r.id,
    name: r.name,
    memberIds: fromJson<string[]>(r.memberIds),
    leadId: r.leadId,
    snoozedUntil: toIso(r.snoozedUntil),
    paused: r.paused,
    preview: r.statusPreview,
    unread: r.statusUnread,
    knownMembers: fromJson<GroupRecord["knownMembers"]>(r.knownMembers),
    createdAt: toIso(r.createdAt),
    updatedAt: toIso(r.updatedAt),
    lastActivityAt: toIso(r.lastActivityAt),
  };
}

export function groupsRepo(db: Db): GroupsRepo {
  return {
    list() {
      return db
        .select()
        .from(groups)
        .orderBy(asc(groups.createdAt), asc(groups.id))
        .all()
        .map(fromRow);
    },
    get(id) {
      const row = db.select().from(groups).where(eq(groups.id, id)).get();
      return row ? fromRow(row) : null;
    },
    insert(group) {
      db.insert(groups).values(toRow(group)).run();
    },
    update(group) {
      const { id, ...rest } = toRow(group);
      db.update(groups).set(rest).where(eq(groups.id, id)).run();
    },
    delete(id) {
      // Runs and cards of the group stay with their bots, out of any group.
      db.update(runs).set({ groupId: null }).where(eq(runs.groupId, id)).run();
      db.update(approvals).set({ groupId: null }).where(eq(approvals.groupId, id)).run();
      db.update(questions).set({ groupId: null }).where(eq(questions.groupId, id)).run();
      db.delete(groups).where(eq(groups.id, id)).run();
    },
  };
}
