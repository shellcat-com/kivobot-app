import { describe, expect, test } from "bun:test";
import type { Item } from "@kivobot/contracts";
import { examples } from "@kivobot/contracts/examples";
import { finishedReply, hear } from "../Announcer";

function reply(id: string, patch: Partial<Item> = {}): Item {
  return { ...examples.items.bot_message, id, streaming: false, ...patch } as Item;
}
const user: Item = { ...examples.items.user_message, id: "u1" };

describe("which reply the announcer reads", () => {
  test("a reply that stops streaming", () => {
    const before = hear([user, reply("b1", { streaming: true })]);
    expect(finishedReply(before, [user, reply("b1")])?.id).toBe("b1");
  });

  test("a reply that arrives complete, without streaming", () => {
    const before = hear([user]);
    expect(finishedReply(before, [user, reply("b1")])?.id).toBe("b1");
  });

  test("the first reply in an empty chat", () => {
    expect(finishedReply(hear([]), [reply("b1")])?.id).toBe("b1");
  });

  test("not a reply that is still streaming, and not one read before", () => {
    const before = hear([user, reply("b1")]);
    expect(finishedReply(before, [user, reply("b1"), reply("b2", { streaming: true })])).toBeNull();
    expect(finishedReply(before, [user, reply("b1")])).toBeNull();
  });

  test("not the replies of an older page that loads above", () => {
    const before = hear([user, reply("b1")]);
    expect(finishedReply(before, [reply("old1"), reply("old2"), user, reply("b1")])).toBeNull();
  });
});
