import { selectProvider } from "../connections";
import { usePanel } from "../panels";
import { shell } from "../shell";

// Where the helpers screens send the user.

/** Settings at Providers, with `connectionId` selected when it is given. */
export function openProviders(connectionId: string | null): void {
  selectProvider(connectionId);
  shell().openSettings("providers");
}

/** The bot's details, where the Helpers switch is. */
export function openHelpersDetails(botId: string): void {
  if (shell().selectedBotId !== botId) shell().openBot(botId);
  usePanel.getState().setTab("details");
  shell().openPanel("helpers");
}
