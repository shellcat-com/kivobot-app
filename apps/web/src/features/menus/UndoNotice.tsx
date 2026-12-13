import { buttonClass, cn, formatShortcut, noticeAreaClass, TOAST_DURATION_MS } from "@kivobot/ui";
import { X } from "lucide-react";
import { useEffect } from "react";
import { t } from "../../copy/en";
import { reportFailure } from "./actions";
import { type UndoEntry, useUndo } from "./undo";

/**
 * The notice after unpin, hide, snooze, or pause: one line and Undo, for five seconds
 * (DESIGN.md, Notice). mod+Z does the same while it shows. It has the look of the shared
 * notice, but its own timer: it lives in this feature's root, outside the shell's notices.
 */
export function UndoNotice() {
  const entries = useUndo((s) => s.entries);
  return (
    <div
      role="status"
      aria-live="polite"
      // 105 spacing units wide, the width of the shared notice, and never wider than the window.
      className={cn(noticeAreaClass, "empty:p-0")}
    >
      {entries.map((entry) => (
        <UndoLine key={entry.id} entry={entry} />
      ))}
    </div>
  );
}

function UndoLine({ entry }: { entry: UndoEntry }) {
  const dismiss = useUndo((s) => s.dismiss);
  useEffect(() => {
    const timer = setTimeout(() => dismiss(entry.id), TOAST_DURATION_MS);
    return () => clearTimeout(timer);
  }, [entry.id, dismiss]);
  return (
    <div
      data-testid="undo-notice"
      className="kv-rise pointer-events-auto flex items-center gap-3 rounded-card bg-surface-1 py-2 pr-2 pl-4 text-body text-fg shadow-2"
    >
      <span className="min-w-0 flex-1 truncate">{entry.text}</span>
      <button
        type="button"
        className={buttonClass("text")}
        aria-keyshortcuts={formatShortcut("mod+z")}
        onClick={() => {
          dismiss(entry.id);
          entry.undo().catch(reportFailure);
        }}
      >
        {t("menus.undo")}
      </button>
      <button
        type="button"
        aria-label={t("menus.close")}
        onClick={() => dismiss(entry.id)}
        className="inline-flex size-(--control-height) items-center justify-center rounded-control text-muted hover:bg-surface-3 hover:text-fg"
      >
        <X className="size-4" strokeWidth={1.5} aria-hidden="true" />
      </button>
    </div>
  );
}
