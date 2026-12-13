import { detectPlatform, keepNoticesAbove } from "@kivobot/ui";
import {
  type ReactNode,
  useCallback,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
} from "react";
import { useBot, useChat, useConnectionStatus, useSettings } from "../../hooks";
import { matchesKeys, shortcutKeys } from "../shell/keys";
import { Announcer } from "./Announcer";
import { PinnedCards } from "./cards/PinnedCards";
import { Composer, WORKING_STATES } from "./composer/Composer";
import { type ChatHost, ChatHostContext } from "./host";
import { isQuestion, usePendingCards } from "./state";
import { Transcript } from "./transcript/Transcript";

export interface ChatViewProps extends ChatHost {
  botId: string;
  /** Drawn above the transcript. The shell puts the bot's header pill here. */
  header?: ReactNode;
}

/**
 * One bot's chat: the transcript, the card that needs the user, and the message box with the
 * model picker in its tool row. The shell renders it in the chat column. Cmd+. stops the run and
 * Cmd+Shift+J moves focus to the card that needs the user, or the keys set in Settings.
 */
export function ChatView(props: ChatViewProps) {
  const bot = useBot(props.botId);
  const chat = useChat(props.botId);
  const cards = usePendingCards(props.botId);
  const { connection } = useConnectionStatus();
  const { settings } = useSettings();
  const pinned = useRef<HTMLDivElement>(null);
  const [jumpSignal, setJumpSignal] = useState(0);
  const hasUnread = (bot?.status.unread ?? 0) > 0;
  const { markRead, stop, send } = chat;
  const working = bot ? WORKING_STATES.has(bot.status.state) : false;

  useEffect(() => {
    if (!hasUnread) return;
    const read = () => {
      if (document.visibilityState === "visible") void markRead();
    };
    read();
    document.addEventListener("visibilitychange", read);
    return () => document.removeEventListener("visibilitychange", read);
  }, [hasUnread, markRead]);

  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      if (event.defaultPrevented) return;
      // The user's keys from Settings (T35).
      const platform = detectPlatform();
      if (matchesKeys(event, shortcutKeys("stop"), platform)) {
        if (!working) return;
        event.preventDefault();
        void stop();
      } else if (matchesKeys(event, shortcutKeys("jumpToCard"), platform)) {
        const target = pinned.current?.querySelector<HTMLElement>(
          "button:not([aria-disabled='true']), [href], [tabindex]:not([tabindex='-1'])",
        );
        if (!target) return;
        event.preventDefault();
        target.focus();
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [working, stop]);

  // A card that had focus leaves when it is answered, and the browser drops focus on the page.
  // Give it to the next card in the same place, or else back to the message box, the stop
  // just before the card, so a keyboard user goes on from where they were.
  const focusInCard = useRef(false);
  const bottom = useRef<HTMLDivElement>(null);
  // Notices sit above everything at the bottom of the chat: the card that needs the user and
  // the message box, with the model picker in its tool row.
  const setBottom = useCallback((el: HTMLDivElement | null) => {
    bottom.current = el;
    const stop = keepNoticesAbove(el);
    return () => {
      bottom.current = null;
      stop?.();
    };
  }, []);
  const firstId = cards[0]?.id ?? null;
  useEffect(() => {
    const el = bottom.current;
    if (!el) return;
    const onFocusIn = (event: FocusEvent) => {
      focusInCard.current = pinned.current?.contains(event.target as Node) ?? false;
    };
    el.addEventListener("focusin", onFocusIn);
    return () => el.removeEventListener("focusin", onFocusIn);
  });
  // biome-ignore lint/correctness/useExhaustiveDependencies: runs when the first card changes.
  useLayoutEffect(() => {
    if (!focusInCard.current) return;
    const active = document.activeElement;
    if (active && active !== document.body && active.isConnected) return;
    focusInCard.current = false;
    const next = pinned.current?.querySelector<HTMLElement>(
      "button:not([aria-disabled='true']), [href], [tabindex]:not([tabindex='-1'])",
    );
    (next ?? bottom.current?.querySelector<HTMLElement>("textarea"))?.focus();
  }, [firstId]);

  const onSent = useCallback(() => setJumpSignal((n) => n + 1), []);
  const host = useMemo<ChatHost>(
    () => ({ onSwitchProvider: props.onSwitchProvider, onOpenProviders: props.onOpenProviders }),
    [props.onSwitchProvider, props.onOpenProviders],
  );

  if (!bot) return null;
  const offline = connection !== "open";
  const first = cards[0];
  const openCard = first ? (isQuestion(first) ? "question" : "approval") : null;
  const animate = settings?.animateAvatars ?? true;

  return (
    <ChatHostContext.Provider value={host}>
      <div data-testid="chat-view" className="flex h-full min-h-0 w-full flex-col">
        {props.header}
        <Transcript
          key={`${bot.id}-transcript`}
          bot={bot}
          chat={chat}
          jumpSignal={jumpSignal}
          animateAvatars={animate}
          disabled={offline}
          onStart={(text) => void send(text).then(onSent)}
        />
        <div
          ref={setBottom}
          className="mx-auto flex w-full max-w-(--chat-width) flex-col gap-1 px-4 pt-2 pb-4"
        >
          <Composer
            key={bot.id}
            bot={bot}
            openCard={openCard}
            send={send}
            stop={stop}
            onSent={onSent}
          />
          <PinnedCards ref={pinned} cards={cards} />
        </div>
        <Announcer
          key={`${bot.id}-announcer`}
          bot={bot}
          items={chat.items}
          loaded={chat.loaded}
          cards={cards}
        />
      </div>
    </ChatHostContext.Provider>
  );
}
