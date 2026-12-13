import { t } from "../../copy/en";
import { groupChatKey } from "../../state/types";
import { revealItem } from "../chat";
import { WIDE_MIN, widthClassFor } from "../shell/layout";
import { shell } from "../shell/store";

/**
 * Opens a bot's chat at one item (T38): a search hit, or the first message of a History day.
 * Beside the chat (1200 px and up) the details panel stays open; narrower, it covers the
 * chat, so it closes. When the item cannot be shown, a notice says so.
 */
export async function openChatAt(
  botId: string,
  itemId: string,
  at: string,
  /** The hit is in a group chat (T41): that group opens instead of the bot's chat. */
  groupId?: string | null,
): Promise<boolean> {
  if (groupId) {
    shell().openGroup(groupId);
  } else {
    shell().openBot(botId);
    if (widthClassFor(globalThis.innerWidth ?? WIDE_MIN) !== "wide") shell().setPanel(false);
  }
  const found = await revealItem(groupId ? groupChatKey(groupId) : botId, itemId, { at });
  if (!found) shell().notify(t("search.notFound"));
  return found;
}
