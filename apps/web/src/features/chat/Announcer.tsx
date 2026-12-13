import type { Bot, BotMessageItem, Item } from "@kivobot/contracts";
import { useEffect, useRef, useState } from "react";
import { t } from "../../copy/en";
import type { PendingCard } from "./state";
import { isQuestion } from "./state";

/** At most this much of a reply is read out. */
const MAX_SPOKEN = 400;

/** What the announcer knew after the last change. */
export interface Heard {
  /** Every item id, in chat order. */
  ids: Set<string>;
  /** Bot messages that were still streaming. */
  streaming: Set<string>;
}

export function hear(items: readonly Item[]): Heard {
  return {
    ids: new Set(items.map((i) => i.id)),
    streaming: new Set(
      items.filter((i) => i.kind === "bot_message" && i.streaming).map((i) => i.id),
    ),
  };
}

/**
 * The bot message to read out: one that just stopped streaming, or a new one that arrived
 * already complete. New means after every item known before, so an older page that loads
 * above is not read.
 */
export function finishedReply(before: Heard, items: readonly Item[]): BotMessageItem | null {
  let lastKnown = -1;
  items.forEach((item, i) => {
    if (before.ids.has(item.id)) lastKnown = i;
  });
  let found: BotMessageItem | null = null;
  items.forEach((item, i) => {
    if (item.kind !== "bot_message" || item.streaming) return;
    const finished = before.streaming.has(item.id);
    const arrivedWhole = !before.ids.has(item.id) && i > lastKnown;
    if (finished || arrivedWhole) found = item;
  });
  return found;
}

/**
 * Screen reader announcements (master plan 10). A finished bot message is read politely. A new
 * card that needs the user is read at once. Neither moves focus. The transcript itself is not
 * live, so streaming deltas and virtualised rows are never read twice. Give it `key={bot.id}`.
 */
export function Announcer(props: {
  bot: Bot;
  items: Item[];
  /** The chat's newest page is loaded. Nothing is read before that. */
  loaded: boolean;
  cards: PendingCard[];
}) {
  const [polite, setPolite] = useState("");
  const [urgent, setUrgent] = useState("");
  const heard = useRef<Heard | null>(null);
  const cardsSeen = useRef<Set<string> | null>(null);

  useEffect(() => {
    if (!props.loaded) {
      heard.current = null;
      return;
    }
    const before = heard.current;
    heard.current = hear(props.items);
    if (before === null) return;
    const reply = finishedReply(before, props.items);
    if (reply) {
      setPolite(t("chat.replied", { name: props.bot.name, text: reply.text.slice(0, MAX_SPOKEN) }));
    }
  }, [props.items, props.loaded, props.bot.name]);

  useEffect(() => {
    const ids = new Set(props.cards.map((c) => c.id));
    const before = cardsSeen.current;
    cardsSeen.current = ids;
    if (before === null) return;
    const added = props.cards.find((c) => !before.has(c.id));
    if (!added) return;
    const title = isQuestion(added) ? (added.questions[0]?.text ?? "") : added.title;
    setUrgent(t("chat.needsYou", { name: props.bot.name, title }));
  }, [props.cards, props.bot.name]);

  return (
    <>
      <div className="sr-only" role="status" aria-live="polite" data-testid="announce-polite">
        {polite}
      </div>
      <div className="sr-only" role="alert" aria-live="assertive" data-testid="announce-urgent">
        {urgent}
      </div>
    </>
  );
}
