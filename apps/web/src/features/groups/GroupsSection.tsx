import type { Bot, Group } from "@kivobot/contracts";
import { cn, IconButton, Tooltip } from "@kivobot/ui";
import { Moon, Pause, Plus } from "lucide-react";
import { useMemo } from "react";
import { t } from "../../copy/en";
import { useBots, useConnectionStatus } from "../../hooks";
import { whenText } from "../menus/format";
import { shell } from "../shell/store";
import { rosterTime } from "../shell/time";
import { GroupAvatar } from "./GroupAvatar";
import { useGroups } from "./hooks";
import { groupOrder, groupRowLine, isSnoozedNow, membersOf } from "./logic";
import { openGroupDialog } from "./store";

/**
 * The roster's Groups section (the shell's `rosterGroups` slot), after Bots. Its heading
 * holds New group. Each row looks like a bot's: the pinwheel of the members' colours, the
 * name, the time, an unread dot, and one line. Snoozed groups sit last, with their time.
 */
export function GroupsSection(props: { selectedId: string | null; dimmed: boolean; now: number }) {
  const { groups } = useGroups();
  const { bots } = useBots();
  const { connection } = useConnectionStatus();
  const ordered = useMemo(() => groupOrder(groups, props.now), [groups, props.now]);
  // A group needs two bots. With fewer, the section waits until there are.
  if (groups.length === 0 && bots.length < 2) return null;
  return (
    <section
      aria-label={t("groups.section")}
      className="flex min-w-0 flex-col"
      data-testid="groups-section"
    >
      <div className="flex items-center justify-between pt-2 pr-1 pl-2">
        <h2 className="pb-1 text-caption font-medium text-muted">{t("groups.section")}</h2>
        <IconButton
          label={t("groups.newGroup")}
          onClick={() => openGroupDialog({ kind: "create" })}
          disabled={connection !== "open" || bots.length < 2}
          disabledReason={bots.length < 2 ? t("groups.dialog.noBots") : t("shell.needsDaemon")}
          data-testid="new-group"
          className="size-7 text-muted"
        >
          <Plus className="size-4" strokeWidth={1.5} aria-hidden="true" />
        </IconButton>
      </div>
      {ordered.length > 0 ? (
        <ul className="flex flex-col gap-0.5">
          {ordered.map((group) => (
            <li key={group.id} className="min-w-0">
              <GroupRow
                group={group}
                selected={group.id === props.selectedId}
                dimmed={props.dimmed}
                now={props.now}
              />
            </li>
          ))}
        </ul>
      ) : null}
    </section>
  );
}

/** A group row's accessible name: name and size, its line, unread, paused, and snooze. */
export function groupRowLabel(group: Group, bots: Record<string, Bot>, now: number): string {
  const line = groupRowLine(group, bots);
  const paused = t("groups.row.paused");
  return [
    t("groups.row.label", { name: group.name, n: membersOf(group, bots).length }),
    line.text,
    group.status.unread > 0 ? t("groups.row.unread") : "",
    group.paused && line.text !== paused ? paused : "",
    isSnoozedNow(group, now) && group.snoozedUntil
      ? t("groups.row.snoozed", { when: whenText(new Date(group.snoozedUntil), new Date(now)) })
      : "",
  ]
    .filter(Boolean)
    .join(". ");
}

/** The groups in the slim rail (the shell's `railGroups` slot): the pinwheel, a tooltip. */
export function RailGroups(props: { selectedId: string | null; dimmed: boolean; now: number }) {
  const { groups } = useGroups();
  const { byId } = useBots();
  const ordered = useMemo(() => groupOrder(groups, props.now), [groups, props.now]);
  if (ordered.length === 0) return null;
  return (
    <>
      <span aria-hidden="true" className="my-2 h-px w-6 bg-border" />
      <ul className="flex flex-col gap-1" aria-label={t("groups.section")}>
        {ordered.map((group) => {
          const selected = group.id === props.selectedId;
          const line = groupRowLine(group, byId);
          return (
            <li key={group.id} className="relative inline-flex">
              <Tooltip
                side="right"
                delayDuration={200}
                content={
                  <span className="flex max-w-60 flex-col gap-0.5 py-0.5">
                    <span className="font-semibold">{group.name}</span>
                    <span className="truncate opacity-80">{line.text}</span>
                  </span>
                }
              >
                <button
                  type="button"
                  data-testid="rail-group"
                  data-group-id={group.id}
                  aria-current={selected ? "page" : undefined}
                  aria-label={groupRowLabel(group, byId, props.now)}
                  onClick={() => shell().openGroup(group.id)}
                  className={cn(
                    "relative flex size-12 items-center justify-center rounded-card",
                    selected ? "bg-surface-3" : "hover:bg-(--hover-wash)",
                    (props.dimmed || isSnoozedNow(group, props.now)) && "opacity-60",
                  )}
                >
                  <GroupAvatar
                    colors={membersOf(group, byId).map((b) => b.avatar.color)}
                    size={32}
                  />
                </button>
              </Tooltip>
              {group.status.unread > 0 ? (
                <span
                  aria-hidden="true"
                  className="pointer-events-none absolute top-1 left-1 size-2.5 rounded-full border-2 border-surface-1 bg-fg"
                />
              ) : null}
              {group.status.needsYou ? (
                <span
                  aria-hidden="true"
                  className="pointer-events-none absolute right-1 bottom-1 size-2 rotate-45 bg-warning"
                />
              ) : null}
            </li>
          );
        })}
      </ul>
    </>
  );
}

export function GroupRow(props: {
  group: Group;
  selected: boolean;
  dimmed?: boolean;
  now: number;
}) {
  const { group, selected } = props;
  const { byId } = useBots();
  const members = membersOf(group, byId);
  const line = groupRowLine(group, byId);
  const unread = group.status.unread > 0;
  const snoozed = isSnoozedNow(group, props.now);
  const label = groupRowLabel(group, byId, props.now);
  return (
    <button
      type="button"
      data-testid="group-row"
      data-group-id={group.id}
      aria-current={selected ? "page" : undefined}
      aria-label={label}
      onClick={() => shell().openGroup(group.id)}
      className={cn(
        "flex h-(--row-height) w-full min-w-0 items-center gap-3 rounded-card px-2 text-left",
        selected ? "bg-surface-3" : "hover:bg-surface-2",
        (props.dimmed || snoozed) && "opacity-60",
      )}
    >
      <GroupAvatar colors={members.map((b) => b.avatar.color)} size={40} />
      <span className="flex min-w-0 flex-1 flex-col">
        <span className="flex min-w-0 items-baseline gap-2">
          <span
            className={cn("min-w-0 truncate text-body", unread ? "font-semibold" : "font-medium")}
          >
            {group.name}
          </span>
          {group.paused ? (
            <Pause
              className="size-3.5 shrink-0 self-center text-muted"
              strokeWidth={1.5}
              aria-hidden="true"
            />
          ) : null}
          {snoozed ? (
            <Moon
              className="size-3.5 shrink-0 self-center text-muted"
              strokeWidth={1.5}
              aria-hidden="true"
            />
          ) : null}
          <span className="ml-auto shrink-0 text-caption text-faint tabular-nums">
            {snoozed && group.snoozedUntil
              ? whenText(new Date(group.snoozedUntil), new Date(props.now))
              : rosterTime(group.lastActivityAt, props.now)}
          </span>
        </span>
        <span className="flex min-w-0 items-center gap-2">
          {line.tone === "quiet" ? (
            <span
              data-testid="group-row-preview"
              className={cn(
                "min-w-0 truncate text-small",
                group.status.preview ? "text-muted" : "text-faint",
              )}
            >
              {line.text}
            </span>
          ) : (
            <span
              data-testid="group-row-status"
              data-tone={line.tone}
              className={cn(
                "flex min-w-0 items-center gap-1.5 text-small",
                line.tone === "needsYou" ? "font-medium text-warning" : "text-muted",
              )}
            >
              <span
                aria-hidden="true"
                className={cn(
                  "inline-block size-1.5 shrink-0",
                  line.tone === "needsYou" ? "rotate-45 bg-warning" : "rounded-full bg-accent",
                )}
              />
              <span className="min-w-0 truncate">{line.text}</span>
            </span>
          )}
          {unread ? (
            <span
              aria-hidden="true"
              data-testid="group-unread-dot"
              className="ml-auto size-2 shrink-0 rounded-full bg-fg"
            />
          ) : null}
        </span>
      </span>
    </button>
  );
}
