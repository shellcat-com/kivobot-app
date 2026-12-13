import { Square, SquareCheck } from "lucide-react";
import { t } from "../../../copy/en";

/**
 * The box of a checklist item (`- [ ]`, `- [x]`). It is drawn, not a checkbox: the reply
 * says what is done, and the reader cannot change it. Screen readers hear "Done:" or
 * "Not done:" before the item.
 */
export function TaskBox(props: { checked: boolean }) {
  const Icon = props.checked ? SquareCheck : Square;
  return (
    <span
      data-testid="task-box"
      data-checked={props.checked ? "true" : "false"}
      className="mr-2 inline-flex align-[-0.2em]"
    >
      <Icon className="size-4 shrink-0 text-muted" strokeWidth={1.5} aria-hidden="true" />
      <span className="sr-only">
        {props.checked ? t("replies.task.done") : t("replies.task.notDone")}
      </span>
    </span>
  );
}
