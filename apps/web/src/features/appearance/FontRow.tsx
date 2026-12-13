import { Select } from "@kivobot/ui";
import type { ReactNode } from "react";
import { SettingsRow } from "../settings/SettingsRow";
import { type FontKind, fontOptions, sizeOptions } from "./fonts";

/** A font and a size for one part of the app, with a live preview under the row. */
export function FontRow(props: {
  kind: FontKind;
  title: string;
  help: string;
  sizeLabel: string;
  font: string;
  size: number;
  onFont: (font: string) => void;
  onSize: (size: number) => void;
  preview?: ReactNode;
}) {
  return (
    <SettingsRow title={props.title} help={props.help} below={props.preview}>
      {({ controlId }) => (
        <div className="flex flex-wrap items-center gap-2" data-testid={`font-row-${props.kind}`}>
          <Select
            id={controlId}
            value={props.font}
            onValueChange={props.onFont}
            options={fontOptions(props.kind, props.font)}
            className="w-44!"
          />
          <Select
            aria-label={props.sizeLabel}
            value={String(props.size)}
            onValueChange={(v) => props.onSize(Number(v))}
            options={sizeOptions(props.kind, props.size)}
            className="w-28! min-w-0!"
          />
        </div>
      )}
    </SettingsRow>
  );
}
