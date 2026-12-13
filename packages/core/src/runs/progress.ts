import type { ProgressItem, RunStatus } from "@kivobot/contracts";

// The bot's live progress line (M2, T52b). The `progress_update` tool reports what the bot
// is doing; the orchestrator keeps one `progress` item per run, updates it in place at most
// once a second, and shows its text as the bot's activity. These are the parts with no state.

/** The shortest time between two writes of one progress item, in milliseconds. */
export const PROGRESS_WRITE_MS = 1_000;

/** The most steps a progress line counts. */
export const PROGRESS_MAX_STEPS = 50;

/** What the bot reports. A step or total left out keeps the one it reported before. */
export interface ProgressInput {
  text: string;
  step?: number | null;
  total?: number | null;
}

/** The fields of a progress item the bot sets. */
export type ProgressFields = Pick<ProgressItem, "text" | "step" | "total">;

/** The new fields from a report over the ones before. Throws a plain message on bad input. */
export function mergeProgress(input: ProgressInput, before: ProgressFields | null): ProgressFields {
  const text = input.text.replace(/\s+/g, " ").trim().slice(0, 120);
  if (text === "") throw new Error("The progress text is empty. Say what you are doing now.");
  const step = input.step === undefined ? (before?.step ?? null) : input.step;
  const total = input.total === undefined ? (before?.total ?? null) : input.total;
  if (step !== null && (!Number.isInteger(step) || step < 1 || step > PROGRESS_MAX_STEPS)) {
    throw new Error(`The step must be a whole number from 1 to ${PROGRESS_MAX_STEPS}.`);
  }
  if (total !== null && (!Number.isInteger(total) || total < 1 || total > PROGRESS_MAX_STEPS)) {
    throw new Error(`The total must be a whole number from 1 to ${PROGRESS_MAX_STEPS}.`);
  }
  if (step !== null && total !== null && step > total) {
    throw new Error(
      `Step ${step} is past the total of ${total}. Raise the total or lower the step.`,
    );
  }
  return { text, step, total };
}

/** The state a progress line ends in: done for a completed run, stopped for any other end. */
export function endedProgressState(status: RunStatus): ProgressItem["state"] {
  return status === "completed" ? "done" : "stopped";
}

/** The line as plain words, for the tool's result: "Step 2 of 4 · Reading the sales file". */
export function progressLine(fields: ProgressFields): string {
  if (fields.step !== null && fields.total !== null) {
    return `Step ${fields.step} of ${fields.total} · ${fields.text}`;
  }
  if (fields.step !== null) return `Step ${fields.step} · ${fields.text}`;
  return fields.text;
}
