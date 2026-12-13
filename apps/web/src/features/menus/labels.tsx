import type { Bot } from "@kivobot/contracts";
import {
  AlarmClock,
  AlarmClockOff,
  CalendarDays,
  Copy,
  Eye,
  EyeOff,
  Fingerprint,
  FolderOpen,
  Forward,
  Link,
  type LucideIcon,
  Mail,
  MailOpen,
  MessageSquarePlus,
  MessageSquareText,
  PanelRight,
  Pause,
  Pencil,
  Pin,
  PinOff,
  Play,
  Shapes,
  Trash2,
} from "lucide-react";
import { t } from "../../copy/en";
import { userTimeZone, whenText } from "./format";
import type { CopyId, ItemId, SubmenuId } from "./items";
import { type PresetId, snoozePresetsIn } from "./snooze";

export const ITEM_ICONS: Record<ItemId, LucideIcon> = {
  newConversation: MessageSquarePlus,
  pin: Pin,
  unpin: PinOff,
  markUnread: Mail,
  markRead: MailOpen,
  pause: Pause,
  resume: Play,
  handOff: Forward,
  rename: Pencil,
  changeAvatar: Shapes,
  details: PanelRight,
  hide: EyeOff,
  unhide: Eye,
  delete: Trash2,
};

export const SUBMENU_ICONS: Record<SubmenuId, LucideIcon> = {
  snooze: AlarmClock,
  copy: Copy,
};

export const COPY_ICONS: Record<CopyId, LucideIcon> = {
  chat: MessageSquareText,
  lastAnswer: MessageSquareText,
  link: Link,
  folder: FolderOpen,
  id: Fingerprint,
};

export const CUSTOM_ICON = CalendarDays;
export const WAKE_ICON = AlarmClockOff;

export function itemLabel(id: ItemId): string {
  return t(`menus.item.${id}`);
}

export function submenuLabel(id: SubmenuId, backFromSnooze: boolean): string {
  if (id === "snooze") return t(backFromSnooze ? "menus.item.snoozeAgain" : "menus.item.snooze");
  return t("menus.item.copy");
}

export function presetLabel(id: PresetId): string {
  return t(`menus.snooze.${id}`);
}

export interface SnoozeChoice {
  id: PresetId;
  label: string;
  at: Date;
  when: string;
}

/** The presets of the Snooze submenu, each with the time it resolves to. */
export function snoozeChoices(now: Date): SnoozeChoice[] {
  return snoozePresetsIn(now, userTimeZone()).map((p) => ({
    id: p.id,
    label: presetLabel(p.id),
    at: p.at,
    when: whenText(p.at, now),
  }));
}

export function isSnoozedNow(bot: Bot, now = Date.now()): boolean {
  return bot.snoozedUntil !== null && Date.parse(bot.snoozedUntil) > now;
}
