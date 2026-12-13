import { createContext, useContext } from "react";

// What the chat asks of the screen around it. The shell (T09) passes these to ChatView.
// An action whose callback is missing is not shown.

export interface ChatHost {
  /** Opens the place where the user picks another provider for this bot. */
  onSwitchProvider?: (botId: string) => void;
  /** Opens Settings, then Providers. */
  onOpenProviders?: () => void;
}

export const ChatHostContext = createContext<ChatHost>({});

export function useChatHost(): ChatHost {
  return useContext(ChatHostContext);
}
