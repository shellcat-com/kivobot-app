import type { ToolCallItem } from "@kivobot/contracts";
import { cn } from "@kivobot/ui";
import { ChevronRight } from "lucide-react";
import { useId, useState } from "react";
import { t } from "../../../copy/en";
import { DiffView } from "./DiffView";
import { TOOL_ICONS, ToolStatus } from "./toolIcons";

/** The command a shell tool ran, or the path a file tool touched, when the input names one. */
export function inputLine(item: ToolCallItem): string | null {
  const input = item.input;
  if (typeof input === "string") return input;
  if (typeof input !== "object" || input === null) return null;
  const record = input as Record<string, unknown>;
  for (const key of ["command", "path", "file_path", "url", "pattern", "query"]) {
    const value = record[key];
    if (typeof value === "string" && value.length > 0) return value;
    if (Array.isArray(value) && value.every((v) => typeof v === "string")) return value.join(" ");
  }
  return null;
}

/**
 * One tool call. The header names it and its state. It opens to the exact input, the output,
 * and the diff. A running tool starts open, so its output shows live.
 */
export function ToolCard(props: { item: ToolCallItem }) {
  const { item } = props;
  const [chosen, setChosen] = useState<boolean | null>(null);
  const open = chosen ?? (item.status === "running" || item.diff !== null);
  const bodyId = useId();
  const Icon = TOOL_ICONS[item.toolKind];
  const line = inputLine(item);
  return (
    <div data-testid="tool-card" data-tool={item.toolKind} className="rounded-card bg-surface-2">
      <button
        type="button"
        aria-expanded={open}
        aria-controls={bodyId}
        onClick={() => setChosen(!open)}
        className="flex min-h-(--control-height) w-full items-center gap-2 rounded-card px-3 py-1.5 text-left text-small hover:bg-surface-3"
      >
        <ChevronRight
          className={cn(
            "size-4 shrink-0 text-muted transition-transform duration-(--duration-press) motion-reduce:transition-none",
            open && "rotate-90",
          )}
          strokeWidth={1.5}
          aria-hidden="true"
        />
        <Icon className="size-4 shrink-0 text-muted" strokeWidth={1.5} aria-hidden="true" />
        <span className="min-w-0 flex-1 truncate">{item.title}</span>
        <ToolStatus status={item.status} />
      </button>
      {open ? (
        <div id={bodyId} className="flex flex-col gap-2 px-3 pb-3">
          {line && line !== item.title && item.diff === null ? (
            <code className="block rounded-control bg-surface-1 px-2 py-1 font-code text-code [overflow-wrap:anywhere] whitespace-pre-wrap">
              {line}
            </code>
          ) : null}
          {item.diff ? <DiffView diff={item.diff} file={line} /> : null}
          {item.output ? (
            <pre
              data-testid="tool-output"
              className="max-h-80 overflow-auto rounded-control bg-surface-1 px-2 py-1.5 font-code text-code text-muted [white-space:var(--code-white-space,pre)] [overflow-wrap:anywhere]"
            >
              {item.output}
            </pre>
          ) : item.diff === null && item.status !== "running" ? (
            <p className="text-caption text-faint">{t("chat.tool.noOutput")}</p>
          ) : null}
        </div>
      ) : null}
    </div>
  );
}
