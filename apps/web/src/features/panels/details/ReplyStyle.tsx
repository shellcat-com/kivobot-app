import { type BillingKind, REPLY_STYLES, type ReplyStyle } from "@kivobot/contracts";
import { cn } from "@kivobot/ui";
import { Info } from "lucide-react";
import { useId } from "react";
import { t } from "../../../copy/en";
import { SaveLine, useSave } from "../parts";

/**
 * Reply style (M2, T52b): Short, Normal, or Detailed, as one three-part control. A radio
 * group, so arrow keys move between the parts; the picked part's help line sits under it.
 * Each change saves on its own and says so, with Try again when it fails.
 */
export function ReplyStylePicker(props: {
  value: ReplyStyle;
  disabled?: boolean;
  onChange: (style: ReplyStyle) => Promise<unknown>;
}) {
  const name = useId();
  const helpId = useId();
  const { save, run, retry } = useSave();
  const inert = props.disabled || save.state === "saving";
  return (
    <div className="flex flex-col gap-2" data-testid="reply-style">
      <fieldset className="flex flex-col gap-2" aria-describedby={helpId}>
        <legend className="sr-only">{t("botTools.replyStyle.label")}</legend>
        <div className="grid grid-cols-3 gap-0.5 rounded-control bg-surface-2 p-0.5">
          {REPLY_STYLES.map((style) => {
            const id = `${name}-${style}`;
            const checked = props.value === style;
            return (
              <label
                key={style}
                htmlFor={id}
                data-testid={`reply-style-${style}`}
                className={cn(
                  "relative flex min-h-(--control-height) items-center justify-center rounded-[calc(var(--radius-control)-2px)] px-2 text-center text-small",
                  "has-[:focus-visible]:outline-2 has-[:focus-visible]:outline-offset-1 has-[:focus-visible]:outline-(--accent) has-[:focus-visible]:outline-solid",
                  checked
                    ? "bg-surface-1 font-medium text-fg shadow-1"
                    : "text-muted hover:text-fg",
                  inert ? "cursor-not-allowed" : "cursor-pointer",
                )}
              >
                <input
                  type="radio"
                  id={id}
                  name={name}
                  value={style}
                  checked={checked}
                  disabled={inert}
                  onChange={() => void run(() => props.onChange(style))}
                  className="sr-only"
                />
                {t(`botTools.replyStyle.${style}`)}
              </label>
            );
          })}
        </div>
      </fieldset>
      <p id={helpId} className="text-small text-muted" data-testid="reply-style-help">
        {t(`botTools.replyStyle.${props.value}Help`)}
      </p>
      <SaveLine save={save} onRetry={retry} />
    </div>
  );
}

/** One quiet line under Runs on when the bot's provider bills as free (M2, T52b). */
export function FreeModelNote(props: { billing: BillingKind | null }) {
  if (props.billing !== "free") return null;
  return (
    <p className="flex items-start gap-1.5 text-small text-muted" data-testid="free-model-note">
      <Info className="mt-0.5 size-3.5 shrink-0" strokeWidth={1.5} aria-hidden="true" />
      {t("botTools.replyStyle.freeModelNote")}
    </p>
  );
}
