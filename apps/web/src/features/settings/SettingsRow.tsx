import { cn, IconButton } from "@kivobot/ui";
import { RotateCcw } from "lucide-react";
import { createContext, type ReactNode, useContext, useId } from "react";
import { t } from "../../copy/en";
import { rowMatches } from "./registry";

// The shared row of every settings pane: a title, one line of help, and a control on the
// right (master plan 8.7). Rows read the search box through context and hide when their
// title does not match. A group hides itself when none of its rows shows.

export const SettingsQuery = createContext("");

export function useSettingsQuery(): string {
  return useContext(SettingsQuery);
}

const FOCUSABLE = "input, button, select, textarea, [tabindex]";

/**
 * Resets a row, then moves focus to the row's control. The reset button goes away once the
 * value is back at its default, and focus must not be left on a button that is gone.
 */
export function resetThenFocus(
  onReset: () => void,
  control: Pick<HTMLElement, "matches" | "focus" | "querySelector"> | null,
): void {
  onReset();
  if (!control) return;
  const target = control.matches(FOCUSABLE)
    ? control
    : control.querySelector<HTMLElement>(FOCUSABLE);
  target?.focus();
}

export interface SettingsRowProps {
  title: string;
  help?: ReactNode;
  /** The control. It gets `controlId` through the render function, for its label. */
  children?: ReactNode | ((ids: { controlId: string; helpId: string }) => ReactNode);
  /** Content under the row, such as an error with Retry. */
  below?: ReactNode;
  className?: string;
  /** The row only shows a value: the title is text, not a label for a control. */
  plain?: boolean;
  /**
   * Puts the value back to its default. The reset button shows only while `changed` is true,
   * so a row at its default stays quiet.
   */
  onReset?: () => void;
  changed?: boolean;
}

export function SettingsRow({
  title,
  help,
  children,
  below,
  className,
  plain,
  onReset,
  changed,
}: SettingsRowProps) {
  const query = useSettingsQuery();
  const controlId = useId();
  const helpId = useId();
  if (!rowMatches(title, query)) return null;
  return (
    <div
      data-settings-row
      className={cn(
        // A hairline between rows, inset from the left like the rows' own text.
        "relative flex min-h-15 flex-col justify-center gap-2 px-4 py-3",
        "not-last:after:pointer-events-none not-last:after:absolute not-last:after:right-0 not-last:after:bottom-0 not-last:after:left-4 not-last:after:h-px not-last:after:bg-border not-last:after:content-['']",
        className,
      )}
    >
      <div className="flex flex-wrap items-center gap-x-6 gap-y-2">
        <div className="flex min-w-0 flex-1 basis-60 flex-col">
          {plain ? (
            <span className="text-body font-medium">{title}</span>
          ) : (
            <label htmlFor={controlId} className="text-body font-medium">
              {title}
            </label>
          )}
          {help ? (
            <p id={helpId} className="text-small text-muted">
              {help}
            </p>
          ) : null}
        </div>
        <div className="flex shrink-0 items-center gap-2">
          {onReset && changed ? (
            <IconButton
              label={t("settings.resetRow", { setting: title })}
              onClick={() => resetThenFocus(onReset, document.getElementById(controlId))}
              className="text-muted hover:text-fg"
              data-testid="settings-row-reset"
            >
              <RotateCcw className="size-3.5" strokeWidth={1.75} aria-hidden="true" />
            </IconButton>
          ) : null}
          {typeof children === "function" ? children({ controlId, helpId }) : children}
        </div>
      </div>
      {below}
    </div>
  );
}

/** One raised card of rows: paper white in light, a step up with a lit top edge in dark. */
export const settingsCardClass = "rounded-card bg-(--card) shadow-(--card-edge)";

/** A headed group of rows on one card. Hidden while a search leaves it empty. */
export function SettingsGroupCard(props: {
  title: string;
  /** One line under the title, outside the card. */
  help?: ReactNode;
  actions?: ReactNode;
  children: ReactNode;
}) {
  return (
    <section className="flex flex-col gap-2.5 has-[[data-settings-row]]:flex [&:not(:has([data-settings-row]))]:hidden">
      <div className="flex items-end justify-between gap-2 px-1">
        <div className="flex min-w-0 flex-col">
          <h3 className="text-section font-semibold">{props.title}</h3>
          {props.help ? <p className="text-small text-muted">{props.help}</p> : null}
        </div>
        {props.actions}
      </div>
      <div className={cn("flex flex-col", settingsCardClass)}>{props.children}</div>
    </section>
  );
}
