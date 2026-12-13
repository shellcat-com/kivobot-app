import type { Bot } from "@kivobot/contracts";
import { ChevronDown, ChevronRight } from "lucide-react";
import { useId, useState } from "react";
import { RosterRow } from "./RosterRow";

/** A headed group of roster rows. A collapsible group starts closed and shows its count. */
export function RosterSection(props: {
  title: string;
  bots: Bot[];
  selectedId: string | null;
  dimmed?: boolean;
  collapsible?: boolean;
  now?: number;
  onOpen: (id: string) => void;
}) {
  const id = useId();
  const [open, setOpen] = useState(!props.collapsible);
  if (props.bots.length === 0) return null;
  const heading = props.collapsible ? (
    <button
      type="button"
      aria-expanded={open}
      aria-controls={id}
      onClick={() => setOpen((v) => !v)}
      className="flex h-(--menu-row-height) w-full items-center gap-1 rounded-control px-2 text-caption font-medium text-muted hover:bg-surface-2"
    >
      {open ? (
        <ChevronDown className="size-4" strokeWidth={1.5} aria-hidden="true" />
      ) : (
        <ChevronRight className="size-4" strokeWidth={1.5} aria-hidden="true" />
      )}
      <span>{props.title}</span>
      <span className="ml-auto tabular-nums">{props.bots.length}</span>
    </button>
  ) : (
    <h2 className="px-2 pt-2 pb-1 text-caption font-medium text-muted">{props.title}</h2>
  );
  return (
    <section aria-label={props.title} className="flex min-w-0 flex-col">
      {heading}
      {open ? (
        <ul id={id} className="flex flex-col gap-0.5">
          {props.bots.map((bot) => (
            <li key={bot.id} className="min-w-0">
              <RosterRow
                bot={bot}
                selected={bot.id === props.selectedId}
                dimmed={props.dimmed}
                now={props.now}
                onOpen={props.onOpen}
              />
            </li>
          ))}
        </ul>
      ) : null}
    </section>
  );
}
