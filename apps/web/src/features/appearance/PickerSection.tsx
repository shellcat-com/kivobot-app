import type { ReactNode } from "react";
import { rowMatches } from "../settings/registry";
import { useSettingsQuery } from "../settings/SettingsRow";

/**
 * A headed group whose control is a set of cards rather than rows (colour scheme, themes).
 * It follows the settings search the same way a SettingsRow does.
 */
export function PickerSection(props: {
  title: string;
  help: string;
  labelId: string;
  /** Buttons at the right of the heading, such as Create theme. */
  actions?: ReactNode;
  children: ReactNode;
}) {
  const query = useSettingsQuery();
  if (!rowMatches(props.title, query)) return null;
  return (
    <section data-settings-row className="flex flex-col gap-3">
      <div className="flex flex-wrap items-end gap-x-4 gap-y-2 px-1">
        <div className="flex min-w-0 flex-1 basis-60 flex-col gap-0.5">
          <h3 id={props.labelId} className="text-section font-semibold">
            {props.title}
          </h3>
          <p className="text-small text-muted">{props.help}</p>
        </div>
        {props.actions ? <div className="flex shrink-0 gap-2">{props.actions}</div> : null}
      </div>
      {props.children}
    </section>
  );
}
