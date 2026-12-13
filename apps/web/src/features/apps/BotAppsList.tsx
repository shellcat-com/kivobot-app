import type { AppInfo, Bot } from "@kivobot/contracts";
import { Button, Skeleton, Switch } from "@kivobot/ui";
import { TriangleAlert } from "lucide-react";
import { useId, useState } from "react";
import { t } from "../../copy/en";
import type { DetailsSlotProps } from "../panels";
import { AppsDialog } from "./AppsDialog";
import { AppTile } from "./AppTile";
import { botMayUse, isBroken, isLinked, linkedIds } from "./catalog";
import { errorText } from "./data/source";
import { openApps, useDialogHost } from "./ui";
import { connectApp, setBotApp, useApps } from "./useApps";

/**
 * The "Apps" slot of a bot's details (master plan 8.9): each connected app with a switch
 * for this bot. A broken connection shows here too, with Reconnect.
 */
export function BotAppsList({ bot, readOnly }: DetailsSlotProps) {
  const host = useDialogHost();
  const state = useApps();
  const [error, setError] = useState<string | null>(null);
  const linked = state.apps.filter(isLinked);
  const linkedList = [...linkedIds(state.apps)];

  return (
    <div className="flex flex-col gap-2" data-testid="bot-apps">
      {state.status === "loading" ? (
        <div role="status" className="flex flex-col gap-2">
          <span className="sr-only">{t("apps.botApps.loading")}</span>
          <Skeleton className="h-8 w-full" />
          <Skeleton className="h-8 w-full" />
        </div>
      ) : state.status === "error" ? (
        <div role="alert" className="flex flex-col items-start gap-2">
          <p className="text-small text-danger">
            {t("apps.botApps.loadFailed", { reason: state.error ?? "" })}
          </p>
          <Button variant="secondary" onClick={state.retry}>
            {t("apps.retry")}
          </Button>
        </div>
      ) : linked.length === 0 ? (
        <div className="flex flex-col items-start gap-2">
          <p className="text-small text-muted">{t("apps.botApps.empty")}</p>
          <Button variant="secondary" onClick={() => openApps()}>
            {t("apps.botApps.open")}
          </Button>
        </div>
      ) : (
        <>
          <ul className="flex flex-col">
            {linked.map((app) => (
              <AppSwitchRow
                key={app.id}
                app={app}
                bot={bot}
                linked={linkedList}
                readOnly={readOnly}
                onError={setError}
              />
            ))}
          </ul>
          <div>
            <Button variant="text" className="-ml-3" onClick={() => openApps()}>
              {t("apps.botApps.open")}
            </Button>
          </div>
        </>
      )}
      {error ? (
        <p role="alert" className="text-small text-danger">
          {error}
        </p>
      ) : null}
      {host ? <AppsDialog /> : null}
    </div>
  );
}

function AppSwitchRow(props: {
  app: AppInfo;
  bot: Bot;
  linked: string[];
  readOnly: boolean;
  onError: (error: string | null) => void;
}) {
  const { app, bot } = props;
  const labelId = useId();
  const [pending, setPending] = useState<boolean | null>(null);
  const on = pending ?? botMayUse(bot, app.id);
  const broken = isBroken(app);
  return (
    <li
      className="flex min-h-11 flex-wrap items-center gap-x-3 gap-y-1 py-1"
      data-testid={`bot-app-${app.id}`}
    >
      <AppTile app={app} size={24} />
      <div className="flex min-w-0 flex-1 flex-col">
        <span id={labelId} className="truncate">
          <span className="sr-only">
            {t("apps.botApps.switchLabel", { bot: bot.name, app: app.name })}
          </span>
          <span aria-hidden="true">{app.name}</span>
        </span>
        {broken ? (
          <span className="flex items-center gap-1 text-small text-warning">
            <TriangleAlert className="size-3.5 shrink-0" strokeWidth={1.5} aria-hidden="true" />
            {t("apps.botApps.broken")}
          </span>
        ) : null}
      </div>
      {broken ? (
        <Button
          variant="text"
          disabled={props.readOnly}
          {...(props.readOnly ? { disabledReason: t("apps.readOnly") } : {})}
          onClick={() => {
            void connectApp(app);
            openApps({ kind: "detail", appId: app.id });
          }}
        >
          {t("apps.botApps.reconnect")}
        </Button>
      ) : null}
      <Switch
        checked={on}
        disabled={props.readOnly || pending !== null}
        aria-labelledby={labelId}
        onCheckedChange={async (next) => {
          setPending(next);
          props.onError(null);
          try {
            await setBotApp(bot, app.id, next, props.linked);
          } catch (e) {
            props.onError(t("apps.botApps.saveFailed", { reason: errorText(e) }));
          } finally {
            setPending(null);
          }
        }}
        data-testid={`bot-app-switch-${app.id}`}
      />
    </li>
  );
}
