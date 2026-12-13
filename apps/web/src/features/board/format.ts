import type { Run } from "@kivobot/contracts";
import { t } from "../../copy/en";
import type { RunSource } from "./model";

// Words for a card: what started the run, and how long it has run or when it ended.

/** "45s", "3m 05s", "1h 02m". Tabular numerals keep it from jumping. */
export function duration(ms: number): string {
  const total = Math.max(0, Math.floor(ms / 1000));
  const h = Math.floor(total / 3600);
  const m = Math.floor((total % 3600) / 60);
  const s = total % 60;
  const pad = (n: number) => String(n).padStart(2, "0");
  if (h > 0) return `${h}h ${pad(m)}m`;
  if (m > 0) return `${m}m ${pad(s)}s`;
  return `${s}s`;
}

/** "10:42 AM" in the user's time zone. */
export function clockTime(iso: string, timeZone: string, locale?: string): string {
  try {
    return new Intl.DateTimeFormat(locale, { timeZone, hour: "numeric", minute: "2-digit" }).format(
      Date.parse(iso),
    );
  } catch {
    return new Date(iso).toLocaleTimeString(locale, { hour: "numeric", minute: "2-digit" });
  }
}

export function sourceText(source: RunSource): string {
  switch (source.kind) {
    case "user":
      return t("board.source.user");
    case "routine":
      return source.name
        ? t("board.source.routine", { name: source.name })
        : t("board.source.routineUnknown");
    case "peer":
      return source.name
        ? t("board.source.peer", { name: source.name })
        : t("board.source.peerUnknown");
    case "reply":
      return t("board.source.reply");
    case "handoff":
      return t("board.source.handoff");
    case "system":
      return t("board.source.system");
    case "helper":
      return source.model
        ? t("board.source.helper", { name: source.parentName, model: source.model })
        : t("board.source.helperNoModel", { name: source.parentName });
  }
}

/** The time line of a card that has ended: "Finished 10:42 AM". */
export function endedText(run: Run, timeZone: string): string {
  const time = run.endedAt ? clockTime(run.endedAt, timeZone) : "";
  switch (run.status) {
    case "failed":
      return t("board.time.failed", { time });
    case "cancelled":
      return t("board.time.cancelled", { time });
    case "interrupted":
      return t("board.time.interrupted", { time });
    case "expired":
      return t("board.time.expired", { time });
    default:
      return t("board.time.completed", { time });
  }
}

/** The one-line reason under a run that did not finish well, or null. */
export function reasonText(run: Run): string | null {
  switch (run.status) {
    case "failed":
      return run.error?.message ? oneLine(run.error.message) : t("board.reason.unknown");
    case "interrupted":
      return t("board.reason.interrupted");
    case "expired":
      return t("board.reason.expired");
    default:
      return null;
  }
}

function oneLine(text: string): string {
  return text.replace(/\s+/g, " ").trim();
}
