import { cn } from "@kivobot/ui";
import { useMemo } from "react";
import { t } from "../../../copy/en";
import { parseDiff } from "../logic/diff";

const SIGN = { add: "+", remove: "−", context: " ", hunk: "", file: "" } as const;
const SPOKEN = { add: "chat.diff.added", remove: "chat.diff.removed" } as const;

/**
 * A file edit as a unified diff. A sign column marks each line, so colour is not the only
 * signal, and a screen reader hears "Added" or "Removed" before the line.
 */
export function DiffView(props: { diff: string; file?: string | null }) {
  const parsed = useMemo(() => parseDiff(props.diff), [props.diff]);
  const file = props.file ?? parsed.file ?? "";
  const summary = t("chat.diff.summary", { added: parsed.added, removed: parsed.removed });
  return (
    <figure
      data-testid="diff-view"
      aria-label={`${t("chat.diff.label", { file })}. ${summary}`}
      className="overflow-hidden rounded-card bg-surface-1"
    >
      <figcaption className="flex items-center justify-between gap-2 px-3 py-1.5 text-caption text-muted">
        <span className="truncate font-code">{file}</span>
        <span className="shrink-0 tabular-nums">
          <span className="text-success">+{parsed.added}</span>{" "}
          <span className="text-danger">−{parsed.removed}</span>
        </span>
      </figcaption>
      <div className="overflow-x-auto pb-1 font-code text-code">
        {parsed.lines.map((line, i) => (
          <div
            // biome-ignore lint/suspicious/noArrayIndexKey: diff lines are identified by their place.
            key={i}
            data-line={line.kind}
            className={cn(
              "flex min-w-fit gap-2 px-3",
              line.kind === "add" && "bg-(--diff-add)",
              line.kind === "remove" && "bg-(--diff-remove)",
              line.kind === "hunk" && "text-muted",
            )}
          >
            <span className="w-3 shrink-0 select-none text-muted" aria-hidden="true">
              {SIGN[line.kind]}
            </span>
            {line.kind === "add" || line.kind === "remove" ? (
              <span className="sr-only">{t(SPOKEN[line.kind])}: </span>
            ) : null}
            <span className="[white-space:var(--code-white-space,pre)] [overflow-wrap:anywhere]">
              {line.text || " "}
            </span>
          </div>
        ))}
      </div>
    </figure>
  );
}
