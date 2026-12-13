import type { ProgressItem } from "@kivobot/contracts";
import { t } from "../../copy/en";

// What a progress item says (M2, T52). Pure, so the tests need no DOM.

export interface ProgressLine {
  text: string;
  /** How far along, from 0 to 1, for the bar. null: no bar. */
  done: number | null;
  /** The run has ended: the line is quiet. */
  ended: boolean;
}

/**
 * While the run works: "Step 2 of 4 · Reading the sales file", "Step 2 · …", or the text
 * alone, with a bar when there is a count. When it ends: "Finished 4 of 4 steps" or
 * "Stopped at step 2 of 4", or just "Finished" and "Stopped" when the bot gave no count.
 */
export function progressLine(
  item: Pick<ProgressItem, "text" | "step" | "total" | "state">,
): ProgressLine {
  const total = item.total;
  const step = item.step === null ? null : total === null ? item.step : Math.min(item.step, total);
  if (item.state === "active") {
    const lead =
      step !== null && total !== null
        ? t("botTools.progress.step", { step, total })
        : step !== null
          ? t("botTools.progress.stepOnly", { step })
          : null;
    return {
      text: lead ? `${lead} · ${item.text}` : item.text,
      done: step !== null && total !== null ? step / total : null,
      ended: false,
    };
  }
  const kind = item.state === "done" ? "done" : "stopped";
  const text =
    step !== null && total !== null
      ? t(`botTools.progress.${kind}`, { step, total })
      : step !== null
        ? t(`botTools.progress.${kind}StepOnly`, { step })
        : t(`botTools.progress.${kind}NoCount`);
  return { text, done: null, ended: true };
}
