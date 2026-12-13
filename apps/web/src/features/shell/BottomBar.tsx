import { cn, keepNoticesAbove } from "@kivobot/ui";
import { LayoutGrid, MessagesSquare, Settings2 } from "lucide-react";
import { t } from "../../copy/en";
import { useSlot } from "./slots";
import { shell, useShell } from "./store";

const tab =
  "flex min-h-11 flex-1 flex-col items-center justify-center gap-0.5 rounded-control text-caption font-medium";

/** Below 840 px: Bots, Board, Apps, and Settings (master plan 8.11). */
export function BottomBar() {
  const boardOpen = useShell((s) => s.boardOpen);
  const Board = useSlot("board");
  const Apps = useSlot("appsButton");
  return (
    <nav
      ref={keepNoticesAbove}
      aria-label={t("shell.bottomBar")}
      className="flex shrink-0 items-stretch gap-1 border-t border-border bg-surface-1 px-2 pt-1 pb-[max(var(--space-1),env(safe-area-inset-bottom))]"
    >
      <button
        type="button"
        aria-current={!boardOpen ? "page" : undefined}
        onClick={() => shell().setBoard(false)}
        className={cn(tab, !boardOpen ? "text-fg" : "text-muted")}
      >
        <MessagesSquare className="size-5" strokeWidth={1.5} aria-hidden="true" />
        {t("shell.bots")}
      </button>
      {Board ? (
        <button
          type="button"
          aria-current={boardOpen ? "page" : undefined}
          onClick={() => shell().setBoard(true)}
          className={cn(tab, boardOpen ? "text-fg" : "text-muted")}
        >
          <LayoutGrid className="size-5" strokeWidth={1.5} aria-hidden="true" />
          {t("shell.board")}
        </button>
      ) : null}
      {Apps ? (
        <div className={cn(tab, "text-muted")}>
          <Apps variant="bottomBar" />
        </div>
      ) : null}
      <button
        type="button"
        onClick={() => shell().openSettings()}
        className={cn(tab, "text-muted")}
      >
        <Settings2 className="size-5" strokeWidth={1.5} aria-hidden="true" />
        {t("shell.settings")}
      </button>
    </nav>
  );
}
