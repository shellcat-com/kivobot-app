import type { Bot } from "@kivobot/contracts";
import type { BotsRepo } from "@kivobot/core/ports";
import { and, asc, eq, isNull } from "drizzle-orm";
import { fromJsonOrNull, toIso, toJsonOrNull, toMs } from "../convert";
import type { Db } from "../db";
import { bots, items } from "../schema";

type Row = typeof bots.$inferSelect;

function toRow(b: Bot): Row {
  return {
    id: b.id,
    name: b.name,
    slug: b.slug,
    avatarShape: b.avatar.shape,
    avatarColor: b.avatar.color,
    job: b.job,
    instructions: b.instructions,
    isPrimary: b.isPrimary,
    hidden: b.hidden,
    pinned: b.pinned,
    canAskTeam: b.canAskTeam,
    templateId: b.templateId,
    snoozedUntil: toMs(b.snoozedUntil),
    paused: b.paused,
    allowedAppIds: toJsonOrNull(b.allowedAppIds),
    helpersAllowed: b.helpersAllowed,
    helperConnectionIds: toJsonOrNull(b.helperConnectionIds),
    connectionId: b.connectionId,
    model: b.model,
    effort: b.effort,
    permissionMode: b.permissionMode,
    workspacePath: b.workspacePath,
    loadProjectInstructions: b.loadProjectInstructions,
    otherModelChoice: b.otherModelChoice ?? null,
    skills: b.skills && b.skills.length > 0 ? JSON.stringify(b.skills) : null,
    replyStyle: b.replyStyle ?? null,
    statusState: b.status.state,
    statusActivity: b.status.activity,
    statusPreview: b.status.preview,
    statusUnread: b.status.unread,
    statusNeedsYou: b.status.needsYou,
    createdAt: toMs(b.createdAt),
    updatedAt: toMs(b.updatedAt),
    lastActivityAt: toMs(b.lastActivityAt),
  };
}

function fromRow(r: Row): Bot {
  return {
    id: r.id,
    name: r.name,
    slug: r.slug,
    avatar: {
      shape: r.avatarShape as Bot["avatar"]["shape"],
      color: r.avatarColor as Bot["avatar"]["color"],
    },
    job: r.job,
    instructions: r.instructions,
    isPrimary: r.isPrimary,
    hidden: r.hidden,
    pinned: r.pinned,
    canAskTeam: r.canAskTeam,
    templateId: r.templateId,
    snoozedUntil: toIso(r.snoozedUntil),
    paused: r.paused,
    allowedAppIds: fromJsonOrNull<string[]>(r.allowedAppIds),
    helpersAllowed: r.helpersAllowed,
    helperConnectionIds: fromJsonOrNull<string[]>(r.helperConnectionIds),
    connectionId: r.connectionId,
    model: r.model,
    effort: r.effort,
    permissionMode: r.permissionMode as Bot["permissionMode"],
    workspacePath: r.workspacePath,
    loadProjectInstructions: r.loadProjectInstructions,
    // Left out when unset, so bots read back equal to bots written before T33.
    ...(r.otherModelChoice
      ? { otherModelChoice: r.otherModelChoice as NonNullable<Bot["otherModelChoice"]> }
      : {}),
    // Left out when none are on, so bots read back equal to bots written before T43.
    ...(r.skills ? { skills: fromJsonOrNull<string[]>(r.skills) ?? [] } : {}),
    // Left out when unset, so bots read back equal to bots written before T52.
    ...(r.replyStyle ? { replyStyle: r.replyStyle as NonNullable<Bot["replyStyle"]> } : {}),
    status: {
      state: r.statusState as Bot["status"]["state"],
      activity: r.statusActivity,
      preview: r.statusPreview,
      unread: r.statusUnread,
      needsYou: r.statusNeedsYou,
    },
    createdAt: toIso(r.createdAt),
    updatedAt: toIso(r.updatedAt),
    lastActivityAt: toIso(r.lastActivityAt),
  };
}

export function botsRepo(db: Db): BotsRepo {
  return {
    list() {
      return db.select().from(bots).orderBy(asc(bots.createdAt), asc(bots.id)).all().map(fromRow);
    },
    get(id) {
      const row = db.select().from(bots).where(eq(bots.id, id)).get();
      return row ? fromRow(row) : null;
    },
    getBySlug(slug) {
      const row = db.select().from(bots).where(eq(bots.slug, slug)).get();
      return row ? fromRow(row) : null;
    },
    insert(bot) {
      db.insert(bots).values(toRow(bot)).run();
    },
    update(bot) {
      const { id, ...rest } = toRow(bot);
      db.update(bots).set(rest).where(eq(bots.id, id)).run();
    },
    delete(id) {
      // The items of the bot's own chat go with it. Its messages in group chats stay (T41).
      db.delete(items)
        .where(and(eq(items.botId, id), isNull(items.groupId)))
        .run();
      db.delete(bots).where(eq(bots.id, id)).run();
    },
  };
}
