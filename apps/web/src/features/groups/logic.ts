import type { Bot, Group } from "@kivobot/contracts";
import { t } from "../../copy/en";
import { namedBots } from "./mentions";

// Pure rules for group chats in the page (M2, T41): roster order, the row's line, and who a
// message goes to. The daemon decides who a message goes to; `recipientsFor` follows the
// same rule so the message box can say it before the user sends.

/** True while the group is snoozed. */
export function isSnoozedNow(group: Group, now: number): boolean {
  return group.snoozedUntil !== null && Date.parse(group.snoozedUntil) > now;
}

/** The roster's order: groups that are not snoozed, newest activity first, then snoozed ones. */
export function groupOrder(groups: Group[], now: number): Group[] {
  const at = (g: Group) => g.lastActivityAt ?? g.createdAt;
  return [...groups].sort(
    (a, b) =>
      Number(isSnoozedNow(a, now)) - Number(isSnoozedNow(b, now)) ||
      at(b).localeCompare(at(a)) ||
      a.createdAt.localeCompare(b.createdAt),
  );
}

/** The member bots that still exist, in the group's order. */
export function membersOf(group: Group, bots: Record<string, Bot>): Bot[] {
  return group.memberIds.map((id) => bots[id]).filter((b): b is Bot => b !== undefined);
}

/** "Kivo", "Kivo and Scout", or "Kivo, Scout and Sage". */
export function namesText(names: string[]): string {
  if (names.length <= 1) return names[0] ?? "";
  const last = names[names.length - 1] as string;
  return t("groups.chat.and", { a: names.slice(0, -1).join(", "), b: last });
}

export type RowTone = "needsYou" | "working" | "quiet";

/** The row's second line: Needs you, who is working, Paused, or the last message. */
export function groupRowLine(
  group: Group,
  bots: Record<string, Bot>,
): { text: string; tone: RowTone } {
  if (group.status.needsYou) return { text: t("groups.row.needsYou"), tone: "needsYou" };
  const active = group.status.activeBotIds
    .map((id) => bots[id]?.name)
    .filter((n): n is string => n !== undefined);
  if (active.length > 2) {
    return {
      text: t("groups.row.workingMany", { name: active[0] ?? "", n: active.length - 1 }),
      tone: "working",
    };
  }
  if (active.length > 0) {
    return { text: t("groups.row.working", { names: namesText(active) }), tone: "working" };
  }
  if (group.paused) return { text: t("groups.row.paused"), tone: "quiet" };
  return { text: group.status.preview || t("groups.row.noMessages"), tone: "quiet" };
}

/**
 * Who a message goes to, the daemon's rule (./mentions.ts): the members it names with
 * `@Name`, in the order named, plus members marked with a chip; with none, the lead.
 * `outsiders` are bots it names that are not in the group: they get nothing.
 */
export function recipientsFor(
  group: Pick<Group, "leadId">,
  members: Bot[],
  text: string,
  mentions: readonly string[],
  everyBot: readonly Bot[] = members,
): { bots: Bot[]; toLead: boolean; outsiders: Bot[] } {
  const named = namedBots(text, everyBot);
  const memberIds = new Set(members.map((b) => b.id));
  const found = named.filter((n) => memberIds.has(n.bot.id)).map((n) => n.bot);
  const outsiders = named.filter((n) => !memberIds.has(n.bot.id)).map((n) => n.bot);
  for (const bot of members) {
    if (mentions.includes(bot.id) && !found.includes(bot)) found.push(bot);
  }
  if (found.length > 0) return { bots: found, toLead: false, outsiders };
  const lead = members.find((b) => b.id === group.leadId) ?? members[0];
  return { bots: lead ? [lead] : [], toLead: true, outsiders };
}

/** The line under the message box: who it goes to, and who it names in vain. */
export function goesToText(result: { bots: Bot[]; toLead: boolean; outsiders?: Bot[] }): string {
  if (result.bots.length === 0) return "";
  const outside = (result.outsiders ?? []).map((b) => b.name);
  const lead = result.bots[0]?.name ?? "";
  if (outside.length > 0) {
    const names = namesText(outside);
    const many = outside.length > 1;
    if (result.toLead) {
      return t(many ? "groups.chat.notMembersLead" : "groups.chat.notMemberLead", {
        names,
        lead,
      });
    }
    return `${t("groups.chat.goesTo", { names: namesText(result.bots.map((b) => b.name)) })}. ${t(
      many ? "groups.chat.notMembers" : "groups.chat.notMember",
      { names },
    )}`;
  }
  if (result.toLead) return t("groups.chat.goesToLead", { name: lead });
  return t("groups.chat.goesTo", { names: namesText(result.bots.map((b) => b.name)) });
}
