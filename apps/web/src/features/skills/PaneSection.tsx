import { cn } from "@kivobot/ui";
import type { ReactNode } from "react";
import { settingsCardClass } from "../settings/SettingsRow";

/**
 * A headed card of rows whose buttons wrap under the heading on a narrow sheet, so neither
 * the heading nor a button is ever squeezed. `notice` sits between the heading and the card,
 * for an error about the buttons (M2, T43: the Skills and Workflows panes).
 */
export function PaneSection(props: {
  title: string;
  help: string;
  actions: ReactNode;
  notice?: ReactNode;
  children: ReactNode;
  "data-testid"?: string;
}) {
  return (
    <section className="flex flex-col gap-2.5" data-testid={props["data-testid"]}>
      <div className="flex flex-wrap items-end justify-between gap-x-4 gap-y-2 px-1">
        <div className="flex min-w-0 flex-1 basis-64 flex-col">
          <h3 className="text-section font-semibold">{props.title}</h3>
          <p className="text-small text-muted">{props.help}</p>
        </div>
        <div className="flex shrink-0 flex-wrap items-center gap-2">{props.actions}</div>
      </div>
      {props.notice}
      {/* A search that leaves no row hides the card, not the heading and its buttons. */}
      <div
        className={cn("flex flex-col [&:not(:has([data-settings-row]))]:hidden", settingsCardClass)}
      >
        {props.children}
      </div>
    </section>
  );
}
