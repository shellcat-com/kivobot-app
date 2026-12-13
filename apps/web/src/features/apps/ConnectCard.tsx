import { Button, cn } from "@kivobot/ui";
import { Plug, TriangleAlert } from "lucide-react";
import { useId } from "react";
import { t } from "../../copy/en";
import type { ItemRendererProps } from "../chat";
import { AppStateButton } from "./AppStateButton";
import { AppsDialog } from "./AppsDialog";
import { AppTile } from "./AppTile";
import { isBroken } from "./catalog";
import { openApps, useDialogHost } from "./ui";
import { useApp, useApps } from "./useApps";

/**
 * The `app_connect` note as a card (master plan 4.17): a bot asked for an app that is not
 * connected, or one whose sign-in broke. It names the bot and the app and has the app's
 * Connect button, which follows the app's state live. `item.ref` is the app's id.
 */
export function ConnectCard({ item, context }: ItemRendererProps<"note">) {
  const titleId = useId();
  const host = useDialogHost();
  useApps();
  const app = useApp(item.ref);
  const bot = context.bot?.name ?? null;
  const appName = app?.name ?? item.ref ?? "";
  const broken = app !== null && isBroken(app);
  const title = broken
    ? t("apps.card.broken", { app: appName })
    : bot
      ? t("apps.card.title", { bot, app: appName })
      : t("apps.card.titleNoBot", { app: appName });

  if (context.nested) {
    return (
      <p className="flex items-center gap-2 text-small text-muted" data-testid="connect-card">
        <Plug className="size-4 shrink-0" strokeWidth={1.5} aria-hidden="true" />
        {title}
      </p>
    );
  }

  return (
    <section
      aria-labelledby={titleId}
      className={cn(
        "flex max-w-(--reading-width) flex-col gap-3 rounded-card bg-surface-2 p-3 text-body text-fg",
        app !== null && app.state !== "connected" && "border-l-4",
        broken ? "border-warning" : "border-accent",
      )}
      data-testid="connect-card"
      data-app={item.ref ?? ""}
    >
      <h3 id={titleId} className="flex items-center gap-2 text-body font-semibold">
        <span className="sr-only">{t("apps.card.kind")}: </span>
        {broken ? (
          <TriangleAlert
            className="size-4 shrink-0 text-warning"
            strokeWidth={1.5}
            aria-hidden="true"
          />
        ) : null}
        {title}
      </h3>
      {item.text ? <p className="text-small [overflow-wrap:anywhere]">{item.text}</p> : null}
      {app ? (
        <div className="flex flex-wrap items-center gap-3">
          <AppTile app={app} />
          <div className="flex min-w-(--text-column-min) flex-1 flex-col">
            <span className="font-medium">{app.name}</span>
            <span className={cn("text-small", broken ? "text-warning" : "text-muted")}>
              {broken ? (app.error ?? t("apps.row.needsReconnect")) : app.summary}
            </span>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            <Button variant="text" onClick={() => openApps({ kind: "detail", appId: app.id })}>
              {t("apps.card.details")}
            </Button>
            <AppStateButton app={app} />
          </div>
        </div>
      ) : (
        <div className="flex flex-wrap items-center gap-2">
          <p className="text-small text-muted">{t("apps.card.unknownApp")}</p>
          <Button variant="secondary" onClick={() => openApps()}>
            {t("apps.card.openApps")}
          </Button>
        </div>
      )}
      {host ? <AppsDialog /> : null}
    </section>
  );
}
