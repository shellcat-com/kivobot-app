import type { Bot } from "@kivobot/contracts";
import { Button, ContextMenu, cn, Dialog, IconButton, Input, Popover } from "@kivobot/ui";
import { ChevronLeft, ChevronRight } from "lucide-react";
import { type KeyboardEvent, useId, useMemo, useRef, useState } from "react";
import { t } from "../../copy/en";
import { useBot } from "../../hooks";
import { useWidthClass } from "../shell/layout";
import { snooze, wake } from "./actions";
import { userTimeZone, wallWhenText } from "./format";
import { CUSTOM_ICON, isSnoozedNow, snoozeChoices, WAKE_ICON } from "./labels";
import { SHEET_CLASS } from "./sheet";
import {
  fromWall,
  MORNING_HOUR,
  monthGrid,
  notBeforeToday,
  onDay,
  parseWhen,
  sameDay,
  toWall,
} from "./snooze";
import { focusRow, menusUi, rowElement, useMenusUi } from "./ui";

const icon = (Icon: typeof CUSTOM_ICON) => (
  <Icon className="size-4" strokeWidth={1.5} aria-hidden="true" />
);

/**
 * The Snooze submenu (master plan 8.10): the five presets, each with the time it resolves
 * to, then Custom…, which opens one popover with a calendar and a typed time. A snoozed bot
 * also gets Wake now.
 */
export function SnoozePicker({ bot, now }: { bot: Bot; now: Date }) {
  const snoozed = isSnoozedNow(bot, now.getTime());
  return (
    <>
      {snoozeChoices(now).map((choice) => (
        <ContextMenu.Item
          key={choice.id}
          data-testid={`snooze-${choice.id}`}
          shortcut={choice.when}
          onSelect={() => void snooze(bot, choice.at, now)}
        >
          {choice.label}
        </ContextMenu.Item>
      ))}
      <ContextMenu.Separator />
      <ContextMenu.Item
        data-testid="snooze-custom"
        icon={icon(CUSTOM_ICON)}
        onSelect={() => {
          const anchor = rowElement(bot.id);
          requestAnimationFrame(() => menusUi().openCustomSnooze(bot.id, anchor));
        }}
      >
        {t("menus.snooze.custom")}
      </ContextMenu.Item>
      {snoozed ? (
        <ContextMenu.Item
          data-testid="snooze-wake"
          icon={icon(WAKE_ICON)}
          onSelect={() => void wake(bot)}
        >
          {t("menus.snooze.wake")}
        </ContextMenu.Item>
      ) : null}
    </>
  );
}

/**
 * "Custom…" in the Snooze submenu: one popover with a calendar and a field that understands
 * typed times such as "sat 9am" (master plan 8.10). Beside the bot's row on a wide screen, a
 * bottom sheet below 840 px.
 */
export function CustomSnoozeHost() {
  const botId = useMenusUi((s) => s.customSnoozeBotId);
  const anchor = useMenusUi((s) => s.anchor);
  const close = useMenusUi((s) => s.closeDialogs);
  const narrow = useWidthClass() === "narrow";
  const bot = useBot(botId);
  if (!bot) return null;
  const done = () => {
    close();
    focusRow(bot.id);
  };
  const title = t("menus.snooze.customTitle", { name: bot.name });
  const body = <CustomSnooze key={bot.id} bot={bot} onDone={done} />;
  if (narrow || !anchor?.isConnected) {
    return (
      <Dialog
        open
        onOpenChange={(open) => {
          if (!open) done();
        }}
        title={title}
        closeLabel={t("menus.close")}
        className={
          narrow ? SHEET_CLASS : "w-[min(calc(var(--space-12)*7),calc(100vw-var(--space-8)))]!"
        }
      >
        {body}
      </Dialog>
    );
  }
  const rect = anchor.getBoundingClientRect();
  return (
    <Popover
      open
      onOpenChange={(open) => {
        if (!open) done();
      }}
      side="right"
      align="start"
      label={title}
      className="w-[calc(var(--space-12)*6.5)] max-w-[calc(100vw-var(--space-8))]"
      trigger={
        // The popover's anchor: an empty box over the bot's row.
        <span
          aria-hidden="true"
          className="pointer-events-none fixed"
          style={{ left: rect.left, top: rect.top, width: rect.width, height: rect.height }}
        />
      }
    >
      <div className="flex flex-col gap-3">
        <p className="text-section font-semibold">{title}</p>
        {body}
      </div>
    </Popover>
  );
}

export function CustomSnooze(props: {
  bot: Bot;
  onDone: () => void;
  now?: Date;
  timeZone?: string;
}) {
  // The calendar and the typed text work on the wall clock of the user's time zone.
  const zone = props.timeZone ?? userTimeZone();
  const realNow = props.now ?? new Date();
  const now = toWall(realNow, zone);
  const [text, setText] = useState("");
  const [picked, setPicked] = useState<Date>(() => defaultPick(now));
  const [busy, setBusy] = useState(false);
  const fieldId = useId();
  const statusId = useId();
  const typed = text.trim().length > 0 ? parseWhen(text, now) : null;
  const target = text.trim().length > 0 ? typed : picked;
  const problem =
    text.trim().length > 0 && typed === null
      ? t("menus.snooze.notUnderstood")
      : target !== null && target.getTime() <= now.getTime()
        ? t("menus.snooze.past")
        : null;

  const submit = async () => {
    if (!target || problem) return;
    setBusy(true);
    await snooze(props.bot, fromWall(target, zone), realNow);
    setBusy(false);
    props.onDone();
  };

  return (
    <div className="flex flex-col gap-3" data-testid="snooze-picker">
      <Calendar
        value={target ?? picked}
        today={now}
        onPick={(day) => {
          setPicked(onDay(day, target ?? picked));
          setText("");
        }}
      />
      <div className="flex flex-col gap-1">
        <label htmlFor={fieldId} className="text-caption font-medium text-muted">
          {t("menus.snooze.field")}
        </label>
        <Input
          id={fieldId}
          data-testid="snooze-field"
          value={text}
          placeholder={t("menus.snooze.fieldHint")}
          aria-describedby={statusId}
          invalid={problem !== null && text.trim().length > 0}
          onChange={(e) => setText(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === "Enter") {
              e.preventDefault();
              void submit();
            }
          }}
        />
        <p
          id={statusId}
          data-testid="snooze-resolves"
          aria-live="polite"
          className={cn("text-small", problem ? "text-danger" : "text-muted")}
        >
          {problem ??
            (target ? t("menus.snooze.resolves", { when: wallWhenText(target, now) }) : "")}
        </p>
      </div>
      <div className="flex justify-end">
        <Button
          variant="primary"
          busy={busy}
          disabled={target === null || problem !== null}
          onClick={() => void submit()}
          data-testid="snooze-confirm"
        >
          {t("menus.snooze.confirm")}
        </Button>
      </div>
    </div>
  );
}

/** Tomorrow at 9:00 AM: the day a custom snooze starts on. */
function defaultPick(now: Date): Date {
  return new Date(now.getFullYear(), now.getMonth(), now.getDate() + 1, MORNING_HOUR, 0);
}

/**
 * A month of days. Arrow keys move by a day or a week, Page Up and Page Down by a month, and
 * Enter or Space picks. Days before today cannot be picked.
 */
export function Calendar(props: { value: Date; today: Date; onPick: (day: Date) => void }) {
  const [month, setMonth] = useState(
    () => new Date(props.value.getFullYear(), props.value.getMonth(), 1),
  );
  const [focusDay, setFocusDay] = useState<Date>(props.value);
  const grid = useRef<HTMLTableElement>(null);
  const days = useMemo(() => monthGrid(month), [month]);
  const startOfToday = new Date(
    props.today.getFullYear(),
    props.today.getMonth(),
    props.today.getDate(),
  );
  const weekdays = useMemo(
    () =>
      days.slice(0, 7).map((d) => ({
        short: d.toLocaleDateString(undefined, { weekday: "narrow" }),
        long: d.toLocaleDateString(undefined, { weekday: "long" }),
      })),
    [days],
  );
  const title = month.toLocaleDateString(undefined, { month: "long", year: "numeric" });
  const inMonth = (d: Date) => d.getMonth() === month.getMonth();
  // One day in the grid takes Tab: the focused one, else the first day that can be picked.
  const tabDay =
    days.find((d) => inMonth(d) && sameDay(d, focusDay)) ??
    days.find((d) => inMonth(d) && d.getTime() >= startOfToday.getTime()) ??
    days.find(inMonth);

  const moveTo = (wanted: Date) => {
    // A past day is disabled and cannot take focus, so the keys stop at today.
    const day = notBeforeToday(wanted, props.today);
    setFocusDay(day);
    if (day.getMonth() !== month.getMonth() || day.getFullYear() !== month.getFullYear()) {
      setMonth(new Date(day.getFullYear(), day.getMonth(), 1));
    }
    requestAnimationFrame(() =>
      grid.current
        ?.querySelector<HTMLElement>(`[data-day="${day.toDateString()}"]`)
        ?.focus({ preventScroll: true }),
    );
  };

  const onKeyDown = (event: KeyboardEvent<HTMLTableElement>) => {
    const steps: Record<string, number> = {
      ArrowLeft: -1,
      ArrowRight: 1,
      ArrowUp: -7,
      ArrowDown: 7,
    };
    const step = steps[event.key];
    if (step !== undefined) {
      event.preventDefault();
      moveTo(new Date(focusDay.getFullYear(), focusDay.getMonth(), focusDay.getDate() + step));
      return;
    }
    if (event.key === "PageUp" || event.key === "PageDown") {
      event.preventDefault();
      const delta = event.key === "PageUp" ? -1 : 1;
      moveTo(new Date(focusDay.getFullYear(), focusDay.getMonth() + delta, focusDay.getDate()));
    }
  };

  const shift = (delta: number) =>
    setMonth(new Date(month.getFullYear(), month.getMonth() + delta, 1));

  return (
    <div className="flex flex-col gap-2" data-testid="snooze-calendar">
      <div className="flex items-center justify-between">
        <IconButton label={t("menus.snooze.previousMonth")} onClick={() => shift(-1)}>
          <ChevronLeft className="size-4" strokeWidth={1.5} aria-hidden="true" />
        </IconButton>
        <span className="text-body font-medium" aria-live="polite">
          {title}
        </span>
        <IconButton label={t("menus.snooze.nextMonth")} onClick={() => shift(1)}>
          <ChevronRight className="size-4" strokeWidth={1.5} aria-hidden="true" />
        </IconButton>
      </div>
      <table
        ref={grid}
        aria-label={t("menus.snooze.calendar")}
        onKeyDown={onKeyDown}
        className="w-full table-fixed border-separate border-spacing-y-0.5"
      >
        <thead>
          <tr>
            {weekdays.map((w) => (
              <th
                key={w.long}
                scope="col"
                abbr={w.long}
                className="text-center text-caption font-normal text-faint"
              >
                {w.short}
              </th>
            ))}
          </tr>
        </thead>
        <tbody>
          {[0, 1, 2, 3, 4, 5].map((week) => (
            <tr key={week}>
              {days.slice(week * 7, week * 7 + 7).map((day) => {
                const past = day.getTime() < startOfToday.getTime();
                const selected = sameDay(day, props.value);
                const shown = inMonth(day);
                const focusable = tabDay !== undefined && sameDay(day, tabDay);
                return (
                  <td key={day.toDateString()} className="p-0 text-center">
                    <button
                      type="button"
                      data-day={day.toDateString()}
                      tabIndex={focusable ? 0 : -1}
                      disabled={past}
                      aria-pressed={selected}
                      aria-label={day.toLocaleDateString(undefined, {
                        weekday: "long",
                        month: "long",
                        day: "numeric",
                      })}
                      onClick={() => {
                        setFocusDay(day);
                        props.onPick(day);
                      }}
                      className={cn(
                        "mx-auto flex size-(--control-height) items-center justify-center rounded-full text-small tabular-nums",
                        selected
                          ? "bg-accent font-semibold text-ink-on-fill"
                          : "hover:bg-surface-3",
                        !shown && !selected && "text-faint",
                        sameDay(day, props.today) && !selected && "font-semibold underline",
                        past && "cursor-not-allowed opacity-40 hover:bg-transparent",
                      )}
                    >
                      {day.getDate()}
                    </button>
                  </td>
                );
              })}
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}
