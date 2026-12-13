import { type Bot, LIMITS } from "@kivobot/contracts";
import { BotAvatar, cn } from "@kivobot/ui";
import { X } from "lucide-react";
import {
  type ClipboardEvent,
  type KeyboardEvent,
  type ReactNode,
  type RefObject,
  useEffect,
  useId,
  useMemo,
  useState,
} from "react";
import { t } from "../../copy/en";
import { useBots } from "../../hooks";
import { takeBotLinks } from "./link";
import {
  afterSend,
  insertAt,
  insertMention,
  keepMentioned,
  type MentionQuery,
  mentionCandidates,
  mentionIds,
  mentionQuery,
  removeToken,
  useMentionIds,
  useMentionStore,
} from "./mentions";

/** One mention in the message box: the bot's avatar and name, and a button that removes it. */
export function MentionChip(props: { bot: Bot; onRemove: () => void }) {
  const { bot } = props;
  return (
    <span
      data-testid="mention-chip"
      data-bot-id={bot.id}
      title={t("handoff.mention.hint", { name: bot.name })}
      className="inline-flex h-7 max-w-full items-center gap-1 rounded-full py-0.5 pr-0.5 pl-1 text-small font-medium whitespace-nowrap [--avatar-ring:var(--surface-3)]"
      style={{ background: `var(--bot-${bot.avatar.color}-soft)` }}
    >
      <BotAvatar shape={bot.avatar.shape} color={bot.avatar.color} size={24} animate={false} />
      <span className="truncate">{t("handoff.mention.label", { name: bot.name })}</span>
      <button
        type="button"
        aria-label={t("handoff.mention.remove", { name: bot.name })}
        onClick={props.onRemove}
        className="inline-flex size-6 items-center justify-center rounded-full text-muted hover:bg-surface-3 hover:text-fg coarse:size-11"
      >
        <X className="size-3.5" strokeWidth={1.5} aria-hidden="true" />
      </button>
    </span>
  );
}

/** The list `@` opens, above the message box. */
export function MentionPicker(props: {
  id: string;
  bots: Bot[];
  active: number;
  onPick: (bot: Bot) => void;
  onHover: (index: number) => void;
}) {
  return (
    <div
      data-testid="mention-picker"
      className="kv-pop absolute right-0 bottom-full left-0 z-30 mb-2 max-h-[calc(var(--space-12)*5)] overflow-y-auto rounded-card bg-surface-1 p-1 shadow-1"
    >
      <div id={props.id} role="listbox" aria-label={t("handoff.mention.list")}>
        {props.bots.length === 0 ? (
          <p className="px-2 py-2 text-small text-muted">{t("handoff.mention.none")}</p>
        ) : (
          props.bots.map((bot, index) => (
            <div
              key={bot.id}
              id={`${props.id}-${index}`}
              role="option"
              tabIndex={-1}
              aria-selected={index === props.active}
              data-testid="mention-option"
              // Keep focus in the message box: pick on pointer down, before it blurs.
              onPointerDown={(e) => {
                e.preventDefault();
                props.onPick(bot);
              }}
              onPointerEnter={() => props.onHover(index)}
              className={cn(
                "flex min-h-(--menu-row-height) cursor-pointer items-center gap-2 rounded-control px-2 [--avatar-ring:var(--surface-1)]",
                index === props.active && "bg-surface-3",
              )}
            >
              <BotAvatar
                shape={bot.avatar.shape}
                color={bot.avatar.color}
                state={bot.status.state}
                size={24}
                animate={false}
              />
              <span className="min-w-0 flex-1 truncate text-body">{bot.name}</span>
              {bot.job ? (
                <span className="max-w-1/2 shrink truncate text-small text-muted">{bot.job}</span>
              ) : null}
            </div>
          ))
        )}
      </div>
    </div>
  );
}

export interface MentionBox {
  /** Props for the textarea: the combobox wiring while the list is open, and paste. */
  inputProps: {
    "aria-expanded"?: boolean;
    "aria-controls"?: string;
    "aria-activedescendant"?: string;
    "aria-autocomplete"?: "list";
    onPaste: (event: ClipboardEvent<HTMLTextAreaElement>) => void;
    onSelect: (event: { currentTarget: HTMLTextAreaElement }) => void;
  };
  /** Call after the text changes, with the box's caret. */
  onChange(value: string, caret: number): void;
  /** Call first in the box's key handler. True when the list used the key. */
  onKeyDown(event: KeyboardEvent<HTMLTextAreaElement>): boolean;
  /** The chips, inside the message box above the text. Null when there are none. */
  chips: ReactNode;
  /** The open list, to place in a `relative` box around the message box. */
  picker: ReactNode;
  /** The ids to send with the message. Keep them with the message: a retry sends the same. */
  mentions: string[];
  /**
   * After a send was accepted: removes the chips that went with it. `sent` is the ids that
   * were sent and `textNow` is what the box holds now. Chips for a newer draft stay.
   */
  clear(sent: string[], textNow: string): void;
}

/**
 * `@` mentions for one message box (master plan 4.18 and 8.10). The message box owns its
 * text; this hook reads it and writes it back through `setText`.
 */
export function useMentionBox(input: {
  /** The message box's key: a bot's id, or `group:<id>` for a group chat (T41). */
  botId: string;
  text: string;
  setText: (text: string) => void;
  box: RefObject<HTMLTextAreaElement | null>;
  /** The bots the list offers. Left out: every bot. A group offers its members (T41). */
  pool?: Bot[];
}): MentionBox {
  const { botId, text, setText, box } = input;
  const { bots: everyBot, byId } = useBots();
  const bots = input.pool ?? everyBot;
  const ids = useMentionIds(botId);
  const setIds = useMentionStore((s) => s.set);
  const [query, setQuery] = useState<MentionQuery | null>(null);
  const [active, setActive] = useState(0);
  const listId = useId();
  const candidates = useMemo(
    () => (query ? mentionCandidates(bots, query.query, botId).slice(0, 8) : []),
    [bots, query, botId],
  );
  const nameOf = (id: string) => byId[id]?.name ?? null;

  // The text changed some other way (an edit, a draft from elsewhere): keep the chips in step.
  // An empty box keeps them: a send empties it first, and a failed send must still carry them.
  useEffect(() => {
    if (text.length === 0) return;
    const kept = keepMentioned(ids, text, (id) => byId[id]?.name ?? null);
    if (kept.length !== ids.length) setIds(botId, kept);
  }, [text, ids, byId, botId, setIds]);

  // Puts the caret after the inserted "@Name ". Focus stays wherever the user moved it since.
  const placeCaret = (caret: number) => {
    requestAnimationFrame(() => {
      const el = box.current;
      if (!el || document.activeElement !== el) return;
      el.setSelectionRange(caret, caret);
    });
  };

  const add = (bot: Bot, list: string[]) =>
    list.includes(bot.id) || list.length >= LIMITS.mentionsPerMessage ? list : [...list, bot.id];

  const pick = (bot: Bot) => {
    const caret = box.current?.selectionStart ?? text.length;
    if (!query) return;
    const next = insertMention(text, query, caret, bot.name);
    setIds(botId, add(bot, ids));
    setText(next.text);
    setQuery(null);
    placeCaret(next.caret);
  };

  const remove = (id: string) => {
    const name = nameOf(id);
    setIds(
      botId,
      ids.filter((x) => x !== id),
    );
    if (name) setText(removeToken(text, name));
    box.current?.focus();
  };

  const open = query !== null;
  const activeIndex = Math.min(active, Math.max(0, candidates.length - 1));

  return {
    inputProps: {
      ...(open
        ? {
            "aria-expanded": true,
            "aria-controls": listId,
            "aria-autocomplete": "list" as const,
            ...(candidates.length > 0
              ? { "aria-activedescendant": `${listId}-${activeIndex}` }
              : {}),
          }
        : {}),
      onPaste: (event) => {
        const pasted = event.clipboardData.getData("text/plain");
        const found = takeBotLinks(pasted, (id) => byId[id] !== undefined);
        if (found.ids.length === 0) return;
        event.preventDefault();
        let list = ids;
        const names: string[] = [];
        for (const id of found.ids) {
          const bot = byId[id];
          if (!bot || id === botId || (input.pool && !input.pool.includes(bot))) continue;
          list = add(bot, list);
          if (list.includes(id)) names.push(`@${bot.name}`);
        }
        const insert = [...names, found.text].filter((s) => s.length > 0).join(" ");
        const caret = event.currentTarget.selectionStart ?? text.length;
        const end = event.currentTarget.selectionEnd ?? caret;
        const base = text.slice(0, caret) + text.slice(end);
        const next = insertAt(base, caret, `${insert} `);
        setIds(botId, list);
        setText(next.text);
        placeCaret(next.caret);
      },
      onSelect: (event) => {
        const el = event.currentTarget;
        const next = mentionQuery(el.value, el.selectionStart ?? el.value.length);
        if (next?.start !== query?.start) setActive(0);
        setQuery(next);
      },
    },
    onChange: (value, caret) => {
      const next = mentionQuery(value, caret);
      if (next?.start !== query?.start) setActive(0);
      setQuery(next);
    },
    onKeyDown: (event) => {
      if (!open) return false;
      if (event.key === "Escape") {
        event.preventDefault();
        event.stopPropagation();
        setQuery(null);
        return true;
      }
      if (candidates.length === 0) return false;
      if (event.key === "ArrowDown" || event.key === "ArrowUp") {
        event.preventDefault();
        const step = event.key === "ArrowDown" ? 1 : -1;
        setActive((activeIndex + step + candidates.length) % candidates.length);
        return true;
      }
      if ((event.key === "Enter" && !event.shiftKey) || event.key === "Tab") {
        if (event.nativeEvent.isComposing || event.keyCode === 229) return false;
        event.preventDefault();
        const bot = candidates[activeIndex];
        if (bot) pick(bot);
        return true;
      }
      return false;
    },
    chips:
      ids.length > 0 ? (
        <fieldset className="flex flex-wrap gap-1 px-1 pt-0.5">
          <legend className="sr-only">{t("handoff.mention.chips")}</legend>
          {ids.map((id) => {
            const bot = byId[id];
            return bot ? <MentionChip key={id} bot={bot} onRemove={() => remove(id)} /> : null;
          })}
        </fieldset>
      ) : null,
    picker: open ? (
      <MentionPicker
        id={listId}
        bots={candidates}
        active={activeIndex}
        onPick={pick}
        onHover={setActive}
      />
    ) : null,
    mentions: ids,
    // Reads the chips as they are now, not as they were when the send began.
    clear: (sent, textNow) => setIds(botId, afterSend(mentionIds(botId), sent, textNow, nameOf)),
  };
}
