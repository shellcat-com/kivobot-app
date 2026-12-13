import { CONTRAST_MAX, CONTRAST_MIN, Slider } from "@kivobot/ui";
import { t } from "../../copy/en";

export const CONTRAST_STEP_PERCENT = 5;

/** The stored contrast (0.8 to 1.5) as a whole percent on the 5 % grid. */
export function toPercent(contrast: number): number {
  const min = Math.round(CONTRAST_MIN * 100);
  const max = Math.round(CONTRAST_MAX * 100);
  const n = Number.isFinite(contrast) ? contrast * 100 : 100;
  const snapped = Math.round(n / CONTRAST_STEP_PERCENT) * CONTRAST_STEP_PERCENT;
  return Math.min(max, Math.max(min, snapped));
}

/** A percent back to the stored number, without float noise (115 gives 1.15). */
export function fromPercent(percent: number): number {
  return Math.round(percent) / 100;
}

/**
 * 80 % to 150 % in steps of 5, with the value beside it. The row it sits in (SettingsRow)
 * gives the reset, shown only while the value is not 100 %.
 */
export function ContrastSlider(props: {
  value: number;
  label: string;
  onChange: (contrast: number) => void;
  id?: string;
}) {
  const percent = toPercent(props.value);
  const text = t("appearance.interface.percent", { value: percent });
  return (
    <div className="flex items-center gap-3" data-testid="contrast-slider" id={props.id}>
      <output
        aria-hidden="true"
        className="min-w-12 rounded-control bg-(--field) px-2 py-0.5 text-center font-code text-caption tabular-nums shadow-[inset_0_0_0_1px_var(--border)]"
      >
        {text}
      </output>
      <Slider
        value={percent}
        min={Math.round(CONTRAST_MIN * 100)}
        max={Math.round(CONTRAST_MAX * 100)}
        step={CONTRAST_STEP_PERCENT}
        aria-label={props.label}
        aria-valuetext={text}
        onValueChange={(p) => props.onChange(fromPercent(p))}
        className="w-44"
      />
    </div>
  );
}

/** True when the contrast is not at its default, 100 %. */
export function contrastChanged(value: number): boolean {
  return toPercent(value) !== 100;
}
