import { describe, expect, test } from "bun:test";
import type { Bot, Group, Item } from "@kivobot/contracts";
import { examples } from "@kivobot/contracts/examples";
import { renderToStaticMarkup } from "react-dom/server";
import { applyEvent, applySnapshot } from "../../state/apply";
import { chatKeyOf, emptyState, groupChatKey } from "../../state/types";
import { bladeColors, GroupAvatar } from "./GroupAvatar";
import {
  goesToText,
  groupOrder,
  groupRowLine,
  isSnoozedNow,
  membersOf,
  namesText,
  recipientsFor,
} from "./logic";

// Group chats in the page (M2, T41): the store keys a group's items by the group, the row's
// line, who a message goes to, and the avatar.

function bot(id: string, name: string, color: Bot["avatar"]["color"] = "teal"): Bot {
  return { ...examples.bot, id, name, avatar: { shape: "crane", color } };
}

const kivo = bot("kivo", "Kivo");
const scout = bot("scout", "Scout", "amber");
const sage = bot("sage", "Sage", "rose");
const bots = { kivo, scout, sage };

function group(over: Partial<Group> = {}): Group {
  return {
    ...examples.group,
    id: "g1",
    memberIds: ["kivo", "scout", "sage"],
    leadId: "kivo",
    ...over,
    status: {
      ...examples.group.status,
      unread: 0,
      needsYou: false,
      activeBotIds: [],
      ...over.status,
    },
  };
}

describe("the store", () => {
  test("a group item goes in the group's chat, not its bot's", () => {
    const ready = applySnapshot(emptyState(), {
      settings: examples.settings,
      bots: [examples.bot],
      connections: [examples.connection],
      approvals: [],
      questions: [],
      groups: [examples.group],
      lastSeq: 1,
    });
    expect(ready.groups[examples.group.id]?.name).toBe("Launch team");
    const inGroup: Item = { ...examples.items.bot_message, id: "x1", groupId: examples.group.id };
    const own: Item = { ...examples.items.bot_message, id: "x2" };
    let state = applyEvent(ready, 2, { type: "item.added", item: inGroup });
    state = applyEvent(state, 3, { type: "item.added", item: own });
    expect(state.chats[groupChatKey(examples.group.id)]?.ids).toEqual(["x1"]);
    expect(state.chats[examples.bot.id]?.ids).toEqual(["x2"]);
    expect(chatKeyOf(inGroup)).toBe(`group:${examples.group.id}`);
    expect(chatKeyOf(own)).toBe(examples.bot.id);

    const deleted = applyEvent(state, 4, { type: "group.deleted", groupId: examples.group.id });
    expect(deleted.groups).toEqual({});
    expect(deleted.chats[groupChatKey(examples.group.id)]).toBeUndefined();
    expect(deleted.items.x1).toBeUndefined();
    expect(deleted.items.x2).toBeDefined();
  });

  test("a deleted bot's group messages stay; its own chat goes", () => {
    let state = applyEvent(emptyState(), 1, {
      type: "item.added",
      item: { ...examples.items.bot_message, id: "g1", groupId: examples.group.id },
    });
    state = applyEvent(state, 2, {
      type: "item.added",
      item: { ...examples.items.bot_message, id: "o1" },
    });
    state = applyEvent(state, 3, { type: "bot.deleted", botId: examples.items.bot_message.botId });
    expect(state.items.g1).toBeDefined();
    expect(state.items.o1).toBeUndefined();
  });

  test("group.updated replaces the group", () => {
    const next = applyEvent(emptyState(), 1, {
      type: "group.updated",
      group: { ...examples.group, name: "Team" },
    });
    expect(next.groups[examples.group.id]?.name).toBe("Team");
  });
});

describe("who a message goes to", () => {
  const members = [kivo, scout, sage];
  test("no @ goes to the lead", () => {
    const result = recipientsFor(group(), members, "what now?", []);
    expect(result).toEqual({ bots: [kivo], toLead: true, outsiders: [] });
    expect(goesToText(result)).toMatch(/^Goes to Kivo, the lead/);
  });

  test("each @Name, in the order named; a longer word is not a name", () => {
    expect(recipientsFor(group(), members, "@sage then @Scout", []).bots).toEqual([sage, scout]);
    expect(recipientsFor(group(), members, "@Sagely", []).toLead).toBe(true);
    expect(goesToText(recipientsFor(group(), members, "@Sage @Scout @Kivo", []))).toBe(
      "Goes to Sage, Scout and Kivo",
    );
  });

  test("the longest name wins, @ in code names nobody, and an outsider is named", () => {
    const sam = bot("sam", "Sam");
    const samLee = bot("samlee", "Sam Lee");
    const pool = [kivo, sam, samLee];
    expect(recipientsFor(group(), pool, "@Sam Lee go", []).bots).toEqual([samLee]);
    expect(recipientsFor(group(), pool, "see `@Sam` and\n```\n@Sam Lee\n```", []).toLead).toBe(
      true,
    );
    const outsider = recipientsFor(
      group(),
      [kivo, scout],
      "@Sage what now",
      [],
      [kivo, scout, sage],
    );
    expect(outsider).toMatchObject({ bots: [kivo], toLead: true, outsiders: [sage] });
    expect(goesToText(outsider)).toBe("Sage is not in this group, so Kivo, the lead, answers");
    expect(
      goesToText(recipientsFor(group(), [kivo, scout], "@Scout @Sage", [], [kivo, scout, sage])),
    ).toBe("Goes to Scout. Sage is not in this group");
  });

  test("a chip counts even when its name left the text", () => {
    expect(recipientsFor(group(), members, "go", ["scout"]).bots).toEqual([scout]);
  });

  test("namesText", () => {
    expect(namesText([])).toBe("");
    expect(namesText(["Kivo"])).toBe("Kivo");
    expect(namesText(["Kivo", "Scout"])).toBe("Kivo and Scout");
  });
});

describe("the roster row", () => {
  test("Needs you, then who works, then Paused, then the last message", () => {
    expect(groupRowLine(group({ status: { ...group().status, needsYou: true } }), bots)).toEqual({
      text: "Needs you",
      tone: "needsYou",
    });
    expect(
      groupRowLine(group({ status: { ...group().status, activeBotIds: ["scout"] } }), bots).text,
    ).toBe("Scout working");
    expect(
      groupRowLine(
        group({ status: { ...group().status, activeBotIds: ["kivo", "scout", "sage"] } }),
        bots,
      ).text,
    ).toBe("Kivo and 2 more working");
    expect(groupRowLine(group({ paused: true }), bots).text).toBe("Paused");
    expect(
      groupRowLine(group({ status: { ...group().status, preview: "Kivo: Hi" } }), bots),
    ).toEqual({ text: "Kivo: Hi", tone: "quiet" });
  });

  test("snoozed groups go last, the rest newest first; deleted members drop out", () => {
    const now = Date.parse("2026-11-23T12:00:00.000Z");
    const a = group({ id: "a", lastActivityAt: "2026-11-23T09:00:00.000Z" });
    const b = group({ id: "b", lastActivityAt: "2026-11-23T11:00:00.000Z" });
    const c = group({
      id: "c",
      lastActivityAt: "2026-11-23T11:30:00.000Z",
      snoozedUntil: "2026-11-23T13:00:00.000Z",
    });
    expect(isSnoozedNow(c, now)).toBe(true);
    expect(groupOrder([a, b, c], now).map((g) => g.id)).toEqual(["b", "a", "c"]);
    expect(membersOf(group({ memberIds: ["kivo", "gone"] }), bots)).toEqual([kivo]);
  });
});

describe("the avatar", () => {
  test("four blades: two members alternate, three go round", () => {
    expect(bladeColors(["teal", "amber"])).toEqual(["teal", "amber", "teal", "amber"]);
    expect(bladeColors(["teal", "amber", "rose"])).toEqual(["teal", "amber", "rose", "teal"]);
    expect(bladeColors([])).toEqual([]);
    const html = renderToStaticMarkup(
      <GroupAvatar colors={["teal", "amber"]} label="Launch team" />,
    );
    expect(html).toContain('role="img"');
    expect(html).toContain("var(--bot-teal-hi)");
    expect(html).toContain("var(--bot-amber-lo)");
  });
});
