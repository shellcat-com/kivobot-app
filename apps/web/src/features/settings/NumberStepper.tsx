import { cn, IconButton, Input } from "@kivobot/ui";
import { Minus, Plus } from "lucide-react";
import { useEffect, useState } from "react";
import { t } from "../../copy/en";

/** The value a typed draft stands for. An empty or unreadable draft means "no change". */
export function draftValue(draft: string, current: number, min: number, max: number): number {
  const text = draft.trim();
  const n = text === "" ? Number.NaN : Number(text);
  return Number.isFinite(n) ? Math.min(max, Math.max(min, Math.round(n))) : current;
}

/** The minus and plus buttons sit inside the field's border, so they are 2 px shorter. */
const STEP_BUTTON = "size-[calc(var(--control-height)-2px)]! text-muted hover:text-fg";

/** A number with minus and plus buttons. Saves on blur, Enter, or a button press. */
export function NumberStepper(props: {
  id?: string;
  value: number;
  min: number;
  max: number;
  step?: number;
  unit?: string;
  disabled?: boolean;
  describedBy?: string;
  onCommit: (value: number) => void;
}) {
  const step = props.step ?? 1;
  const [draft, setDraft] = useState(String(props.value));
  useEffect(() => setDraft(String(props.value)), [props.value]);
  const commit = (n: number) => {
    const next = draftValue(String(n), props.value, props.min, props.max);
    setDraft(String(next));
    if (next !== props.value) props.onCommit(next);
  };
  const commitDraft = () => commit(draftValue(draft, props.value, props.min, props.max));
  return (
    <div className="flex h-(--control-height) items-center rounded-control border border-border-control bg-(--field) shadow-[0_1px_1px_var(--shadow-color)]">
      <IconButton
        label={t("settings.stepper.less")}
        noTooltip
        className={STEP_BUTTON}
        disabled={props.disabled || props.value <= props.min}
        onClick={() => commit(props.value - step)}
      >
        <Minus className="size-4" strokeWidth={1.5} aria-hidden="true" />
      </IconButton>
      <Input
        id={props.id}
        inputMode="numeric"
        value={draft}
        disabled={props.disabled}
        aria-describedby={props.describedBy}
        onChange={(e) => setDraft(e.target.value.replace(/[^\d]/g, ""))}
        onBlur={commitDraft}
        onKeyDown={(e) => {
          if (e.key === "Enter") commitDraft();
          if (e.key === "ArrowUp") {
            e.preventDefault();
            commit(props.value + step);
          }
          if (e.key === "ArrowDown") {
            e.preventDefault();
            commit(props.value - step);
          }
        }}
        className={cn(
          "h-full! rounded-none! border-0! bg-transparent! px-1! tabular-nums",
          props.unit ? "w-14! text-right" : "w-30! text-center",
        )}
      />
      {props.unit ? (
        <span className="w-16 truncate px-1 text-small text-muted">{props.unit}</span>
      ) : null}
      <IconButton
        label={t("settings.stepper.more")}
        noTooltip
        className={STEP_BUTTON}
        disabled={props.disabled || props.value >= props.max}
        onClick={() => commit(props.value + step)}
      >
        <Plus className="size-4" strokeWidth={1.5} aria-hidden="true" />
      </IconButton>
    </div>
  );
}
