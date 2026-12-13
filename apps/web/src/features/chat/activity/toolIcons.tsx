import type { ToolCallItem, ToolKind } from "@kivobot/contracts";
import {
  Ban,
  Bot,
  Check,
  CircleDashed,
  Compass,
  FilePen,
  FilePlus,
  FileText,
  Globe,
  ListTodo,
  type LucideIcon,
  Plug,
  Search,
  SquareTerminal,
  TriangleAlert,
  Wrench,
} from "lucide-react";
import { t } from "../../../copy/en";

export const TOOL_ICONS: Record<ToolKind, LucideIcon> = {
  shell: SquareTerminal,
  file_read: FileText,
  file_edit: FilePen,
  file_write: FilePlus,
  search: Search,
  web_fetch: Globe,
  web_search: Globe,
  browser: Compass,
  mcp: Plug,
  subagent: Bot,
  todo: ListTodo,
  other: Wrench,
};

/** The tool's state as a mark and a word. Never colour alone. */
export function ToolStatus(props: { status: ToolCallItem["status"] }) {
  const word = t(`chat.tool.${props.status}`);
  const mark =
    props.status === "running" ? (
      <CircleDashed className="size-3.5 text-fg" strokeWidth={2} aria-hidden="true" />
    ) : props.status === "completed" ? (
      <Check className="size-3.5 text-success" strokeWidth={2} aria-hidden="true" />
    ) : props.status === "failed" ? (
      <TriangleAlert className="size-3.5 text-danger" strokeWidth={2} aria-hidden="true" />
    ) : (
      <Ban className="size-3.5 text-warning" strokeWidth={2} aria-hidden="true" />
    );
  return (
    <span
      className="inline-flex shrink-0 items-center gap-1 text-caption text-muted"
      data-status={props.status}
    >
      {mark}
      {word}
    </span>
  );
}
