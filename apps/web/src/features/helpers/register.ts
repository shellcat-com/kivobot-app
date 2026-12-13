import { t } from "../../copy/en";
import { useAppStore, useBot } from "../../hooks";
import {
  registerItemRenderer,
  registerMessageAction,
  registerNoteRenderer,
  revealItem,
} from "../chat";
import { registerDetailsSlot } from "../panels";
import { registerCommands } from "../shell";
import { useShell } from "../shell/store";
import { BotHelpersSettings } from "./BotHelpersSettings";
import { HelperItemRow } from "./HelperItem";
import { HelperUnavailableNote } from "./HelperUnavailableNote";
import { SecondOpinionAction } from "./SecondOpinionMenu";
import { forgetRunsOnSnapshot } from "./store";
import { ANSWER_MARKER } from "./VerdictBlock";
import { canCheck } from "./words";

// Plugs the helpers screens into the chat (T08), the details panel (T13), and the command
// palette. Loaded by shell/loadFeatures.ts; tests call `registerHelpers()` by hand.

/** The open chat's last answer that can be checked, or null. */
function useLastAnswerId(botId: string | null): string | null {
  return useAppStore((s) => {
    if (botId === null) return null;
    const ids = s.chats[botId]?.ids ?? [];
    for (let i = ids.length - 1; i >= 0; i--) {
      const item = s.items[ids[i] as string];
      if (item && canCheck(item)) return item.id;
    }
    return null;
  });
}

/** Brings the answer into view and opens its "Check with another model" list. */
async function checkAnswer(botId: string, itemId: string): Promise<void> {
  if (!(await revealItem(botId, itemId, { focus: false }))) return;
  const action = document.querySelector<HTMLElement>(`[${ANSWER_MARKER}="${CSS.escape(itemId)}"]`);
  action?.focus({ preventScroll: true });
  action?.click();
}

export function registerHelpers(): void {
  registerItemRenderer("helper", HelperItemRow);
  registerNoteRenderer("helper_unavailable", HelperUnavailableNote);
  registerMessageAction({
    id: "second-opinion",
    order: 30,
    appliesTo: canCheck,
    Component: SecondOpinionAction,
  });
  registerDetailsSlot("helpers", BotHelpersSettings);
  forgetRunsOnSnapshot();
  registerCommands("helpers", () => {
    const bot = useBot(useShell((s) => s.selectedBotId));
    const answerId = useLastAnswerId(bot?.id ?? null);
    if (!bot || answerId === null) return [];
    return [
      {
        id: "helpers.checkLastAnswer",
        group: "actions" as const,
        label: `${t("helpers.secondOpinion.action")}: ${bot.name}`,
        keywords: [t("helpers.secondOpinion.title"), bot.name],
        needsDaemon: true,
        run: () => void checkAnswer(bot.id, answerId),
      },
    ];
  });
}

registerHelpers();
