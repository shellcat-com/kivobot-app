import { t } from "../../copy/en";
import { useAppStore } from "../../hooks";
import { toWall, whenParts } from "./snooze";

/** The user's time zone (Settings.timeZone), or this computer's before settings load. */
export function userTimeZone(): string {
  return (
    useAppStore.getState().settings?.timeZone ?? Intl.DateTimeFormat().resolvedOptions().timeZone
  );
}

/**
 * A wake time as people say it, on the clock of the user's time zone: "6:00 PM",
 * "Tomorrow, 9:00 AM", "Mon, 9:00 AM".
 */
export function whenText(
  target: Date,
  now: Date = new Date(),
  locale?: string,
  timeZone: string = userTimeZone(),
): string {
  return wallWhenText(toWall(target, timeZone), toWall(now, timeZone), locale);
}

/** The same, for two wall dates (see snooze.ts) that are already on the user's clock. */
export function wallWhenText(target: Date, now: Date, locale?: string): string {
  const parts = whenParts(target, now, locale);
  switch (parts.kind) {
    case "today":
      return t("menus.when.today", { time: parts.time });
    case "tomorrow":
      return t("menus.when.tomorrow", { time: parts.time });
    case "week":
      return t("menus.when.week", { day: parts.day, time: parts.time });
    case "later":
      return t("menus.when.later", { date: parts.date, time: parts.time });
  }
}
