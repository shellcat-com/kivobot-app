import type { AppInfo } from "@kivobot/contracts";
import { cn } from "@kivobot/ui";
import { TriangleAlert } from "lucide-react";
import { useId } from "react";
import { t } from "../../copy/en";
import { useWidthClass } from "../shell";
import { AppStateButton } from "./AppStateButton";
import { AppTile } from "./AppTile";
import { isAvailable, isBroken, unavailableReason } from "./catalog";
import { useAppsUi } from "./ui";

/**
 * One app (master plan 8.9, DESIGN.md Row): a tile, the name, one line on what a bot can do,
 * and one button. The name opens the detail view; the button connects. A broken connection
 * or a failed connect replaces the line with the reason. An app that is not available yet
 * gives its reason and has no button. One that waits for a client id or KivoBot's client
 * file still opens, because its detail view is where those are set (T45).
 */
export function AppRow(props: { app: AppInfo; onOpen: (app: AppInfo) => void }) {
  const { app } = props;
  const lineId = useId();
  const failure = useAppsUi((s) => s.failures[app.id] ?? null);
  const available = isAvailable(app);
  const openable = available || app.availability === "needs_client_file";
  const problem = available
    ? failure
      ? t("apps.row.failed", { reason: failure })
      : isBroken(app)
        ? (app.error ?? t("apps.row.needsReconnect"))
        : app.state === "not_connected" && app.error
          ? app.error
          : null
    : null;
  const line = available ? (problem ?? app.summary) : unavailableReason(app);
  // At the narrow width the button sits under the text, so the line keeps the row's width.
  const stacked = useWidthClass() === "narrow";

  return (
    <li
      className={cn(
        // --tile-backdrop tells the tile's badge ring which colour the row has right now.
        "flex min-h-16 gap-3.5 rounded-card px-3 py-2.5 hover:bg-surface-2 hover:[--tile-backdrop:var(--surface-2)]",
        stacked ? "items-start" : "items-center",
      )}
      data-testid={`app-row-${app.id}`}
      data-state={app.state}
    >
      <AppTile app={app} connected={app.state === "connected"} />
      <div
        className={cn(
          "flex min-w-0 flex-1 gap-x-3 gap-y-2",
          stacked ? "flex-col items-start" : "items-center",
        )}
      >
        {openable ? (
          <button
            type="button"
            onClick={() => props.onOpen(app)}
            aria-describedby={lineId}
            className="flex min-w-0 flex-1 flex-col items-start rounded-control text-left"
            data-testid={`app-open-${app.id}`}
          >
            <span className="font-medium leading-snug">{app.name}</span>
            <Line
              id={lineId}
              problem={problem !== null}
              text={line}
              clamp={available && problem === null}
            />
          </button>
        ) : (
          <div className="flex min-w-0 flex-1 flex-col">
            <span className="font-medium leading-snug">{app.name}</span>
            <Line id={lineId} problem={false} text={line} />
          </div>
        )}
        {available ? <AppStateButton app={app} /> : null}
      </div>
    </li>
  );
}

function Line(props: { id: string; problem: boolean; text: string; clamp?: boolean }) {
  return (
    <span
      id={props.id}
      className={cn(
        "mt-0.5 flex items-start gap-1 text-small",
        props.problem ? "text-warning" : "text-muted",
      )}
    >
      {props.problem ? (
        <TriangleAlert className="mt-0.5 size-3.5 shrink-0" strokeWidth={1.5} aria-hidden="true" />
      ) : null}
      {/* A summary keeps to two lines so rows stay even; the detail view has it all. */}
      <span className={cn("min-w-0 [overflow-wrap:anywhere]", props.clamp && "line-clamp-2")}>
        {props.text}
      </span>
    </span>
  );
}
