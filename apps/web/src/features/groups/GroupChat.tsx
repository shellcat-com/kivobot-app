import type { Bot, Group, Item } from "@kivobot/contracts";
import { BotAvatar, Button, detectPlatform, IconButton, keepNoticesAbove, Menu } from "@kivobot/ui";
import {
  ArrowRight,
  BellRing,
  ChevronLeft,
  Copy,
  Download,
  Moon,
  MoreHorizontal,
  Pause,
  Pencil,
  Play,
  Trash2,
} from "lucide-react";
import {
  forwardRef,
  type ReactNode,
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
} from "react";
import { t } from "../../copy/en";
import { useBots, useConnectionStatus, useSettings } from "../../hooks";
import { groupChatKey } from "../../state/types";
import {
  type PendingCard,
  PinnedCards,
  renderItem,
  Transcript,
  type TranscriptVariant,
  useGroupPendingCards,
} from "../chat";
import { whenText } from "../menus/format";
import { snoozePresetsIn } from "../menus/snooze";
import { saveFile } from "../settings/DataPane";
import { matchesKeys, shortcutKeys } from "../shell/keys";
import { shell } from "../shell/store";
import { GroupAvatar } from "./GroupAvatar";
import { GroupComposer } from "./GroupComposer";
import { groupActions, useGroup, useGroupChat } from "./hooks";
import { isSnoozedNow, membersOf } from "./logic";
import { openGroupDialog } from "./store";

/** Items a bot made that show its avatar and name above them in the group. */
const SPOKEN: ReadonlySet<Item["kind"]> = new Set([
  "bot_message",
  "approval",
  "question",
  "limit_reached",
]);

/** Who made an item: a bot, or a bot that left the group or was deleted (T41). */
interface Who {
  name: string;
  avatar: Bot["avatar"];
  left: boolean;
}

function whoMade(botId: string, group: Group, bots: Record<string, Bot>): Who | null {
  const former = group.formerMembers.find((m) => m.id === botId);
  const bot = bots[botId];
  if (bot) return { name: bot.name, avatar: bot.avatar, left: former !== undefined };
  return former ? { name: former.name, avatar: former.avatar, left: true } : null;
}

/** The member's avatar and name above what it said or asks. */
function Speaker(props: { who: Who | null }) {
  const { who } = props;
  if (!who) return null;
  return (
    <div
      className="flex items-center gap-1.5 pb-1 [--avatar-ring:var(--bg)]"
      data-testid="group-speaker"
    >
      <BotAvatar shape={who.avatar.shape} color={who.avatar.color} size={24} animate={false} />
      <span className="text-caption font-medium text-muted">{who.name}</span>
      {who.left ? (
        <span className="text-caption text-faint">· {t("groups.chat.leftGroup")}</span>
      ) : null}
    </div>
  );
}

/**
 * One group chat (the shell's `groupChat` slot): the header, the members, the transcript,
 * the card that needs the user with the member who asks, and the message box. Each item is
 * drawn as in a bot's chat, tinted with the colour of the bot that made it.
 */
export function GroupChat(props: { groupId: string; showBack: boolean }) {
  const group = useGroup(props.groupId);
  const { byId } = useBots();
  if (!group) return null;
  return <GroupChatBody group={group} bots={byId} showBack={props.showBack} />;
}

function GroupChatBody(props: { group: Group; bots: Record<string, Bot>; showBack: boolean }) {
  const { group, bots } = props;
  const chat = useGroupChat(group.id);
  const cards = useGroupPendingCards(group.id);
  const { connection } = useConnectionStatus();
  const { settings } = useSettings();
  const members = membersOf(group, bots);
  const lead = members.find((b) => b.id === group.leadId) ?? members[0];
  const working = group.status.activeBotIds.length > 0;
  const [jumpSignal, setJumpSignal] = useState(0);
  const pinned = useRef<HTMLDivElement>(null);
  const { markRead, stop, send } = chat;
  const hasUnread = group.status.unread > 0;

  useEffect(() => {
    if (!hasUnread) return;
    const read = () => {
      if (document.visibilityState === "visible") void markRead();
    };
    read();
    document.addEventListener("visibilitychange", read);
    return () => document.removeEventListener("visibilitychange", read);
  }, [hasUnread, markRead]);

  // The stop and jump-to-card keys, as in a bot's chat.
  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      if (event.defaultPrevented) return;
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

  const setBottom = useCallback((el: HTMLDivElement | null) => keepNoticesAbove(el), []);

  const variant = useMemo<TranscriptVariant>(
    () => ({
      label: t("groups.chat.label", { name: group.name }),
      revealKey: groupChatKey(group.id),
      renderItem: (item) => {
        const bot = bots[item.botId];
        const body = renderItem(item, { botId: item.botId, bot: bot ?? null });
        // A note from a member's run, such as "Stopped.", says whose run it was.
        const spoken = SPOKEN.has(item.kind) || (item.kind === "note" && item.runId !== null);
        if (!spoken) return body;
        return (
          <div data-testid="group-item" data-bot-id={item.botId}>
            <Speaker who={whoMade(item.botId, group, bots)} />
            {body}
          </div>
        );
      },
      empty: <GroupEmpty group={group} lead={lead} members={members} />,
    }),
    [group, bots, lead, members],
  );

  const onSent = useCallback(() => setJumpSignal((n) => n + 1), []);

  return (
    <div className="flex min-h-0 flex-1 flex-col" data-testid="group-chat" data-group-id={group.id}>
      <GroupHeader group={group} members={members} showBack={props.showBack} />
      {lead ? (
        <Transcript
          key={`${group.id}-transcript`}
          bot={lead}
          chat={chat}
          variant={variant}
          jumpSignal={jumpSignal}
          animateAvatars={settings?.animateAvatars ?? true}
          disabled={connection !== "open"}
          onStart={() => {}}
        />
      ) : (
        <div className="flex min-h-0 flex-1 flex-col overflow-y-auto">
          <GroupEmpty group={group} lead={undefined} members={members} />
        </div>
      )}
      <div
        ref={setBottom}
        className="mx-auto flex w-full max-w-(--chat-width) flex-col gap-1 px-4 pt-2 pb-4"
      >
        <GroupComposer
          group={group}
          members={members}
          working={working}
          send={send}
          stop={stop}
          onSent={onSent}
        />
        <GroupCards ref={pinned} cards={cards} bots={bots} />
      </div>
    </div>
  );
}

/**
 * The card that needs the user, with the member who asks, drawn above the message box. In
 * the page it comes after the box, so it is the next Tab stop, as in a bot's chat.
 */
const GroupCards = forwardRef<HTMLDivElement, { cards: PendingCard[]; bots: Record<string, Bot> }>(
  function GroupCards(props, ref) {
    const first = props.cards[0];
    const bot = first ? props.bots[first.botId] : undefined;
    if (!first) return null;
    return (
      <div className="order-first flex flex-col" data-testid="group-pinned">
        {bot ? (
          // PinnedCards draws itself first with `order-first`; so does this line, before it.
          <p className="order-first flex items-center gap-1.5 px-1 pb-1 text-caption font-medium text-muted [--avatar-ring:var(--bg)]">
            <BotAvatar
              shape={bot.avatar.shape}
              color={bot.avatar.color}
              size={24}
              animate={false}
            />
            {t("groups.chat.cardFrom", { name: bot.name })}
          </p>
        ) : null}
        <PinnedCards ref={ref} cards={props.cards} />
      </div>
    );
  },
);

function GroupEmpty(props: { group: Group; lead: Bot | undefined; members: Bot[] }) {
  return (
    <div
      data-testid="group-empty"
      className="m-auto flex max-w-md flex-col items-center gap-3 px-4 py-12 text-center"
    >
      <GroupAvatar colors={props.members.map((b) => b.avatar.color)} size={64} />
      <h2 className="text-section font-semibold">
        {t("groups.chat.emptyTitle", { name: props.group.name })}
      </h2>
      <p className="text-small text-muted">
        {props.lead
          ? t("groups.chat.emptyBody", { lead: props.lead.name })
          : t("groups.chat.emptyNoLead")}
      </p>
    </div>
  );
}

/** The pill with the group's name, its members, and the group's menu. */
function GroupHeader(props: { group: Group; members: Bot[]; showBack: boolean }) {
  const { group, members } = props;
  const { settings } = useSettings();
  const now = Date.now();
  const snoozed = isSnoozedNow(group, now);
  let banner: ReactNode = null;
  if (members.length < 2) {
    banner = (
      <p
        className="flex flex-wrap items-center justify-center gap-2 text-small text-muted"
        role="status"
      >
        {t("groups.header.tooFew")}
        <Button variant="text" onClick={() => openGroupDialog({ kind: "edit", groupId: group.id })}>
          {t("groups.header.addBot")}
        </Button>
      </p>
    );
  } else if (group.paused) {
    banner = (
      <p
        className="flex flex-wrap items-center justify-center gap-2 text-small text-muted"
        role="status"
      >
        <Pause className="size-3.5" strokeWidth={1.5} aria-hidden="true" />
        {t("groups.header.paused")}
        <Button
          variant="text"
          onClick={() => void groupActions.update({ id: group.id, paused: false })}
        >
          {t("groups.header.resume")}
        </Button>
      </p>
    );
  }
  return (
    <div className="flex w-full shrink-0 flex-col gap-2 px-4 pt-3 pb-2">
      <div className="relative flex min-h-(--control-height) items-center justify-center">
        {props.showBack ? (
          <div className="absolute left-0">
            <IconButton
              label={t("shell.back")}
              noTooltip
              onClick={() => shell().back()}
              data-testid="back-to-roster"
            >
              <ChevronLeft className="size-5" strokeWidth={1.5} aria-hidden="true" />
            </IconButton>
          </div>
        ) : null}
        <div className="max-w-[calc(100%-var(--space-12)*2)]">
          <button
            type="button"
            data-testid="group-header-pill"
            aria-label={t("groups.header.open", { name: group.name })}
            onClick={() => openGroupDialog({ kind: "edit", groupId: group.id })}
            className="flex min-w-0 max-w-full items-center gap-2 rounded-full bg-surface-2 py-1 pr-3 pl-1.5 hover:bg-surface-3"
          >
            <GroupAvatar colors={members.map((b) => b.avatar.color)} size={24} />
            <span className="truncate text-body font-semibold">{group.name}</span>
            <span className="shrink-0 text-small text-faint">
              {t("groups.header.members", { n: members.length })}
            </span>
            {snoozed ? (
              <Moon className="size-3.5 shrink-0 text-muted" strokeWidth={1.5} aria-hidden="true" />
            ) : null}
          </button>
        </div>
        <div className="absolute right-0">
          <GroupMenu group={group} snoozed={snoozed} />
        </div>
      </div>
      <ul
        className="flex flex-wrap items-center justify-center gap-1.5"
        aria-label={t("groups.dialog.members")}
        data-testid="group-members"
      >
        {members.map((bot) => {
          const active = group.status.activeBotIds.includes(bot.id);
          return (
            <li key={bot.id}>
              <button
                type="button"
                onClick={() => shell().openBot(bot.id)}
                title={bot.job ?? bot.name}
                className="flex h-7 items-center gap-1 rounded-full py-0.5 pr-2 pl-0.5 text-caption [--avatar-ring:var(--bg)] hover:bg-surface-2"
                style={{ background: `var(--bot-${bot.avatar.color}-soft)` }}
              >
                <BotAvatar
                  shape={bot.avatar.shape}
                  color={bot.avatar.color}
                  state={active ? bot.status.state : undefined}
                  size={24}
                  animate={settings?.animateAvatars ?? true}
                />
                <span className="font-medium text-fg">{bot.name}</span>
                {bot.id === group.leadId ? (
                  <span className="text-muted">· {t("groups.header.lead")}</span>
                ) : null}
                {active ? <span className="text-muted">· {t("groups.header.working")}</span> : null}
              </button>
            </li>
          );
        })}
      </ul>
      {banner}
    </div>
  );
}

/** Edit, Snooze or Wake, Pause or Resume, Copy as Markdown, Save as a zip, Hand off, and Delete. */
function GroupMenu(props: { group: Group; snoozed: boolean }) {
  const { group } = props;
  const { settings } = useSettings();
  const { connection } = useConnectionStatus();
  const offline = connection !== "open";
  const icon = (Icon: typeof Pencil) => (
    <Icon className="size-4" strokeWidth={1.5} aria-hidden="true" />
  );
  const fail = (e: unknown) =>
    shell().notify(t("shell.couldNotDo", { reason: e instanceof Error ? e.message : String(e) }));
  const presets = snoozePresetsIn(new Date(), settings?.timeZone ?? "UTC");
  return (
    <Menu.Root>
      <Menu.Trigger asChild>
        <IconButton label={t("groups.header.menu", { name: group.name })} data-testid="group-menu">
          <MoreHorizontal className="size-4" strokeWidth={1.5} aria-hidden="true" />
        </IconButton>
      </Menu.Trigger>
      <Menu.Content align="end">
        <Menu.Item
          icon={icon(Pencil)}
          onSelect={() => openGroupDialog({ kind: "edit", groupId: group.id })}
        >
          {t("groups.menu.edit")}
        </Menu.Item>
        {props.snoozed ? (
          <Menu.Item
            icon={icon(BellRing)}
            disabled={offline}
            onSelect={() =>
              void groupActions.update({ id: group.id, snoozedUntil: null }).catch(fail)
            }
          >
            {t("groups.menu.wake")}
          </Menu.Item>
        ) : (
          <Menu.Sub>
            <Menu.SubTrigger icon={icon(Moon)} disabled={offline}>
              {t("groups.menu.snooze")}
            </Menu.SubTrigger>
            <Menu.SubContent>
              {presets.map((p) => (
                <Menu.Item
                  key={p.id}
                  data-testid={`group-snooze-${p.id}`}
                  onSelect={() =>
                    void groupActions
                      .update({ id: group.id, snoozedUntil: p.at.toISOString() })
                      .catch(fail)
                  }
                  shortcut={whenText(p.at)}
                >
                  {t(`menus.snooze.${p.id}`)}
                </Menu.Item>
              ))}
            </Menu.SubContent>
          </Menu.Sub>
        )}
        <Menu.Item
          icon={icon(group.paused ? Play : Pause)}
          disabled={offline}
          data-testid="group-pause"
          onSelect={() =>
            void groupActions.update({ id: group.id, paused: !group.paused }).catch(fail)
          }
        >
          {group.paused ? t("groups.menu.resume") : t("groups.menu.pause")}
        </Menu.Item>
        <Menu.Separator />
        <Menu.Item
          icon={icon(Copy)}
          disabled={offline}
          onSelect={() =>
            void groupActions
              .exportAll(group.id)
              .then(async ({ markdown }) => {
                await navigator.clipboard.writeText(markdown);
                shell().notify(t("groups.menu.copied"));
              })
              .catch(fail)
          }
        >
          {t("groups.menu.exportAll")}
        </Menu.Item>
        <Menu.Item
          icon={icon(Download)}
          disabled={offline}
          data-testid="group-export-zip"
          onSelect={() =>
            void groupActions
              .exportZip(group.id)
              .then((r) => {
                saveFile(r.fileName, r.zipBase64);
                shell().notify(t("groups.menu.saved", { file: r.fileName }));
              })
              .catch(fail)
          }
        >
          {t("groups.menu.exportZip")}
        </Menu.Item>
        <Menu.Item
          icon={icon(ArrowRight)}
          disabled={offline}
          onSelect={() => openGroupDialog({ kind: "handoff", groupId: group.id })}
        >
          {t("groups.menu.handOff")}
        </Menu.Item>
        <Menu.Separator />
        <Menu.Item
          danger
          icon={icon(Trash2)}
          data-testid="group-delete"
          onSelect={() => openGroupDialog({ kind: "delete", groupId: group.id })}
        >
          {t("groups.menu.delete")}
        </Menu.Item>
      </Menu.Content>
    </Menu.Root>
  );
}
