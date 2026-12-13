import { AVATAR_COLORS, AVATAR_SHAPES, type Avatar } from "@kivobot/contracts";
import { AVATAR_COLOR_NAMES, AVATAR_SHAPE_NAMES, BotAvatar, cn } from "@kivobot/ui";
import { useId } from "react";
import { t } from "../../copy/en";

// Native radio buttons, so the arrow keys, Tab, and screen readers work as people expect.
// The input is visually hidden; its label draws the choice and the focus ring.

const choice =
  "flex cursor-pointer items-center justify-center border-2 has-[:focus-visible]:outline-2 has-[:focus-visible]:outline-offset-2 has-[:focus-visible]:outline-accent";

/** The shape grid and the colour row of the create-bot dialog (master plan 8.8). */
export function AvatarPicker(props: { value: Avatar; onChange: (avatar: Avatar) => void }) {
  const { shape, color } = props.value;
  const group = useId();
  return (
    <div className="flex flex-col gap-4">
      <fieldset className="grid grid-cols-6 justify-items-center gap-1">
        <legend className="sr-only">{t("bots.picker.shape")}</legend>
        {AVATAR_SHAPES.map((s) => {
          const on = s === shape;
          return (
            <label
              key={s}
              data-testid={`shape-${s}`}
              className={cn(
                choice,
                "size-12 rounded-card",
                on ? "border-fg bg-surface-3" : "border-transparent hover:bg-surface-2",
              )}
            >
              <input
                type="radio"
                name={`${group}-shape`}
                value={s}
                checked={on}
                onChange={() => props.onChange({ shape: s, color })}
                className="sr-only"
              />
              <span className="sr-only">{AVATAR_SHAPE_NAMES[s]}</span>
              <BotAvatar shape={s} color={color} size={32} animate={false} />
            </label>
          );
        })}
      </fieldset>
      <fieldset className="flex flex-wrap justify-center gap-1">
        <legend className="sr-only">{t("bots.picker.colour")}</legend>
        {AVATAR_COLORS.map((c) => {
          const on = c === color;
          return (
            <label
              key={c}
              data-testid={`colour-${c}`}
              className={cn(choice, "size-8 rounded-full", on ? "border-fg" : "border-transparent")}
            >
              <input
                type="radio"
                name={`${group}-colour`}
                value={c}
                checked={on}
                onChange={() => props.onChange({ shape, color: c })}
                className="sr-only"
              />
              <span className="sr-only">{AVATAR_COLOR_NAMES[c]}</span>
              <span
                aria-hidden="true"
                className="size-5 rounded-full"
                style={{ background: `var(--bot-${c})` }}
              />
            </label>
          );
        })}
      </fieldset>
    </div>
  );
}
