import type { AppInfo, Bot } from "@kivobot/contracts";
import { BotAvatar, Button, cn, Input, ScrollArea, Switch } from "@kivobot/ui";
import { ChevronLeft, Info, TriangleAlert } from "lucide-react";
import { type ReactNode, useId, useState } from "react";
import { t } from "../../copy/en";
import { useBots, useSettings } from "../../hooks";
import { AppStateButton } from "./AppStateButton";
import { AppTile } from "./AppTile";
import { ClientSetup } from "./ClientSetup";
import {
  appText,
  botMayUse,
  botsUsing,
  isAvailable,
  isBroken,
  isLinked,
  linkedIds,
  nameList,
  usesToken,
} from "./catalog";
import { errorText } from "./data/source";
import { hasMacAccess, MacAccessDenied, MacAccessPath, MacAccessPrompt } from "./MacAccess";
import { ToolLevelList } from "./ToolLevelList";
import { appsUi, useAppsUi } from "./ui";
import {
  cancelConnect,
  connectApp,
  disconnectApp,
  openSignIn,
  removeCustomApp,
  setBotApp,
  useApps,
  useAppTools,
  useOnline,
} from "./useApps";

/**
 * One app (master plan 8.9): what it does, three example requests, the connect step, what
 * bots can read and change with a level per tool, who runs the server and its address, the
 * bots that may use it, and Disconnect, which says what stops working.
 */
export function AppDetail(props: { app: AppInfo }) {
  const { app } = props;
  const online = useOnline();
  const readOnly = !online;
  const tools = useAppTools(app);
  const text = appText(app);
  const tokenStep = usesToken(app) && app.state !== "connected" && app.state !== "connecting";

  return (
    <div className="flex min-h-0 flex-1 flex-col gap-3" data-testid={`app-detail-${app.id}`}>
      <div>
        <Button
          variant="text"
          className="-ml-3"
          icon={<ChevronLeft className="size-4" strokeWidth={1.5} aria-hidden="true" />}
          onClick={() => appsUi().setView({ kind: "list" })}
          // The search box that opened this view is gone, so focus starts here.
          autoFocus
          data-testid="apps-back"
        >
          {t("apps.back")}
        </Button>
      </div>
      <ScrollArea className="min-h-0 flex-1" label={app.name}>
        <div className="flex flex-col gap-5 pr-1 pb-2">
          <div className="flex flex-wrap items-center gap-3">
            <AppTile app={app} size={48} />
            <div className="flex min-w-0 flex-1 flex-col">
              <h3 className="text-section font-semibold">{app.name}</h3>
              <p className="text-small text-muted">{app.summary}</p>
            </div>
            {/* An app that waits for a client id gets its button once one is set (T45). */}
            {tokenStep || !isAvailable(app) ? null : <AppStateButton app={app} direct />}
          </div>

          {/* A refused Calendar or Reminders: the box says it all, so no "Could not connect" line. */}
          {hasMacAccess(app) && app.access.denied && app.state !== "connecting" ? (
            <MacAccessDenied app={app} />
          ) : (
            <ConnectStatus app={app} />
          )}
          {tokenStep ? <TokenForm app={app} readOnly={readOnly} /> : null}
          {(app.needsClient || app.clientId) && app.kind !== "mac" && !usesToken(app) ? (
            <ClientSetup app={app} readOnly={readOnly} />
          ) : null}
          {app.kind === "mac" && app.state !== "connected" && !app.access?.denied ? (
            hasMacAccess(app) && app.access.path === "eventkit" ? (
              <MacAccessPrompt app={app} />
            ) : (
              <MacNotice app={app} />
            )
          ) : null}

          <Section title={t("apps.detail.whatItDoes")}>
            <p>{text.description}</p>
          </Section>

          <Section title={t("apps.detail.tryAsking")}>
            <ul className="flex flex-col gap-1">
              {text.examples.map((example) => (
                <li key={example} className="rounded-card bg-surface-2 px-3 py-2 text-small">
                  {example}
                </li>
              ))}
            </ul>
          </Section>

          <Section title={t("apps.tools.title")}>
            <ToolLevelList
              app={app}
              load={tools.load}
              readOnly={readOnly}
              onLevel={tools.setLevel}
            />
          </Section>

          <Section title={t("apps.detail.server")}>
            {hasMacAccess(app) ? (
              <MacAccessPath app={app} />
            ) : (
              <p className="text-small">{t(`apps.detail.runBy.${app.kind}`, { name: app.name })}</p>
            )}
            {app.kind !== "mac" ? (
              <p className="text-small text-muted">
                {t("apps.detail.address")}:{" "}
                {app.host ? (
                  <code className="font-code text-code text-fg" data-testid="app-host">
                    {app.host}
                  </code>
                ) : (
                  t("apps.detail.noAddress")
                )}
              </p>
            ) : null}
          </Section>

          <BotsSection app={app} readOnly={readOnly} />
          <DisconnectSection app={app} readOnly={readOnly} />
        </div>
      </ScrollArea>
    </div>
  );
}

function Section(props: { title: string; children: ReactNode }) {
  const id = useId();
  return (
    <section aria-labelledby={id} className="flex flex-col gap-2">
      <h4 id={id} className="text-body font-semibold">
        {props.title}
      </h4>
      {props.children}
    </section>
  );
}

function Callout(props: {
  tone: "info" | "warning" | "danger";
  children: ReactNode;
  role?: "alert" | "status";
  testId?: string;
}) {
  const Icon = props.tone === "info" ? Info : TriangleAlert;
  return (
    <div
      role={props.role}
      className={cn(
        "flex items-start gap-2 rounded-card bg-surface-2 p-3 text-small",
        props.tone !== "info" && "border-l-4",
        props.tone === "warning" && "border-warning",
        props.tone === "danger" && "border-danger",
      )}
      data-testid={props.testId}
    >
      <Icon
        className={cn(
          "mt-0.5 size-4 shrink-0",
          props.tone === "info"
            ? "text-muted"
            : props.tone === "warning"
              ? "text-warning"
              : "text-danger",
        )}
        strokeWidth={1.5}
        aria-hidden="true"
      />
      <div className="flex min-w-0 flex-1 flex-col gap-2">{props.children}</div>
    </div>
  );
}

/** Connecting, a failed connect, or a broken sign-in, each with its next step. */
function ConnectStatus(props: { app: AppInfo }) {
  const { app } = props;
  const failure = useAppsUi((s) => s.failures[app.id] ?? null);
  const signIn = useAppsUi((s) => s.signIn[app.id] ?? null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  if (app.state === "connecting") {
    return (
      <Callout tone="info" role="status" testId="app-connecting">
        <p>{t("apps.detail.connecting", { name: app.name })}</p>
        <div className="flex flex-wrap gap-2">
          {signIn ? (
            <Button variant="secondary" onClick={() => openSignIn(signIn)}>
              {t("apps.detail.openSignIn")}
            </Button>
          ) : null}
          <Button
            variant="text"
            busy={busy}
            onClick={async () => {
              setBusy(true);
              setError(null);
              try {
                await cancelConnect(app);
              } catch (e) {
                setError(t("apps.detail.cancelFailed", { reason: errorText(e) }));
              } finally {
                setBusy(false);
              }
            }}
            data-testid="app-cancel"
          >
            {t("apps.detail.cancel")}
          </Button>
        </div>
        {error ? <p className="text-danger">{error}</p> : null}
      </Callout>
    );
  }
  if (failure) {
    return (
      <Callout tone="danger" role="alert" testId="app-failure">
        <p>{t("apps.detail.connectFailed", { reason: failure })}</p>
      </Callout>
    );
  }
  if (app.state === "not_connected" && app.error) {
    // Such as a custom server that turned out to need a sign-in.
    return (
      <Callout tone="info" role="status" testId="app-note">
        <p>{app.error}</p>
      </Callout>
    );
  }
  if (isBroken(app)) {
    return (
      <Callout tone="warning" role="status" testId="app-broken">
        <p>
          {app.state === "error" && app.connectedAt === null
            ? t("apps.detail.connectFailed", { reason: app.error ?? "" })
            : t("apps.detail.needsReconnect", { name: app.name })}
        </p>
        {app.state === "needs_reconnect" && app.error ? (
          <p className="text-muted">{app.error}</p>
        ) : null}
      </Callout>
    );
  }
  return null;
}

/** GitHub and the like: a personal access token instead of a sign-in page (master plan 4.17). */
function TokenForm(props: { app: AppInfo; readOnly: boolean }) {
  const id = useId();
  const hintId = useId();
  const [token, setToken] = useState("");
  const [missing, setMissing] = useState(false);
  const [busy, setBusy] = useState(false);
  return (
    <form
      className="flex flex-col gap-2"
      onSubmit={async (e) => {
        e.preventDefault();
        if (!token.trim()) {
          setMissing(true);
          return;
        }
        const sent = token.trim();
        // The token leaves the form now, whatever the answer (master plan 7.7).
        setToken("");
        setBusy(true);
        await connectApp(props.app, sent);
        setBusy(false);
      }}
      data-testid="app-token-form"
    >
      <label htmlFor={id} className="text-small font-medium">
        {t("apps.token.label")}
      </label>
      <Input
        id={id}
        type="password"
        autoComplete="off"
        value={token}
        invalid={missing}
        aria-describedby={hintId}
        onChange={(e) => {
          setToken(e.target.value);
          setMissing(false);
        }}
        data-testid="app-token"
      />
      <p id={hintId} className="text-small text-muted">
        {missing ? <span className="text-danger">{t("apps.token.required")} </span> : null}
        {t("apps.token.hint", { name: props.app.name })}
      </p>
      <div>
        <Button
          type="submit"
          variant="primary"
          busy={busy}
          disabled={props.readOnly}
          {...(props.readOnly ? { disabledReason: t("apps.readOnly") } : {})}
        >
          {t("apps.token.connect")}
        </Button>
      </div>
    </form>
  );
}

/** Before the first macOS prompt: which program macOS will name, and why (master plan 4.17). */
function MacNotice(props: { app: AppInfo }) {
  return (
    <Callout tone="info" testId="app-mac-notice">
      <p className="font-medium text-fg">{t("apps.mac.title")}</p>
      <p>{t("apps.mac.body", { name: props.app.name })}</p>
      <p className="text-muted">{t("apps.mac.later")}</p>
    </Callout>
  );
}

function BotsSection(props: { app: AppInfo; readOnly: boolean }) {
  const { app } = props;
  const { bots } = useBots();
  const { apps } = useApps();
  const animate = useSettings().settings?.animateAvatars ?? false;
  const [error, setError] = useState<string | null>(null);
  const linked = [...linkedIds(apps)];
  return (
    <Section title={t("apps.detail.bots", { name: app.name })}>
      {!isLinked(app) ? (
        <p className="text-small text-muted">{t("apps.detail.botsAfterConnect")}</p>
      ) : bots.length === 0 ? (
        <p className="text-small text-muted">{t("apps.detail.noBots")}</p>
      ) : (
        <>
          <p className="text-small text-muted">{t("apps.detail.botsHint")}</p>
          <ul className="flex flex-col" data-testid="app-bots">
            {bots.map((bot) => (
              <BotSwitchRow
                key={bot.id}
                bot={bot}
                app={app}
                linked={linked}
                readOnly={props.readOnly}
                animate={animate}
                onError={setError}
              />
            ))}
          </ul>
          {error ? (
            <p role="alert" className="text-small text-danger">
              {error}
            </p>
          ) : null}
        </>
      )}
    </Section>
  );
}

function BotSwitchRow(props: {
  bot: Bot;
  app: AppInfo;
  linked: string[];
  readOnly: boolean;
  animate: boolean;
  onError: (error: string | null) => void;
}) {
  const { bot, app } = props;
  const labelId = useId();
  const [pending, setPending] = useState<boolean | null>(null);
  const on = pending ?? botMayUse(bot, app.id);
  return (
    <li className="flex min-h-11 items-center gap-3 py-1">
      <BotAvatar
        shape={bot.avatar.shape}
        color={bot.avatar.color}
        size={24}
        animate={props.animate}
      />
      <span id={labelId} className="min-w-0 flex-1 truncate">
        <span className="sr-only">
          {t("apps.detail.botSwitch", { bot: bot.name, name: app.name })}
        </span>
        <span aria-hidden="true">{bot.name}</span>
      </span>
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
            props.onError(t("apps.detail.botSaveFailed", { reason: errorText(e) }));
          } finally {
            setPending(null);
          }
        }}
        data-testid={`app-bot-${bot.id}`}
      />
    </li>
  );
}

/** Disconnect asks once and says what stops working. A custom connector can then be removed. */
function DisconnectSection(props: { app: AppInfo; readOnly: boolean }) {
  const { app } = props;
  const { bots } = useBots();
  const [confirm, setConfirm] = useState<"disconnect" | "remove" | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const linked = isLinked(app) && app.state !== "connecting";
  if (!linked && app.kind !== "custom") return null;
  const users = botsUsing(bots, app.id).map((b) => b.name);
  const readOnlyProps = props.readOnly
    ? { disabled: true, disabledReason: t("apps.readOnly") }
    : {};

  async function run(kind: "disconnect" | "remove") {
    setBusy(true);
    setError(null);
    try {
      if (kind === "disconnect") await disconnectApp(app);
      else await removeCustomApp(app);
      setConfirm(null);
    } catch (e) {
      setError(
        t(kind === "disconnect" ? "apps.detail.disconnectFailed" : "apps.detail.removeFailed", {
          reason: errorText(e),
        }),
      );
    } finally {
      setBusy(false);
    }
  }

  return (
    <section
      className="flex flex-col gap-2 border-border border-t pt-4"
      data-testid="app-disconnect"
    >
      {confirm === "disconnect" ? (
        <Callout tone="danger" testId="app-disconnect-confirm">
          <p className="font-medium text-fg">
            {t("apps.detail.disconnectTitle", { name: app.name })}
          </p>
          <p>{t("apps.detail.disconnectBody", { name: app.name })}</p>
          <p>
            {users.length > 0
              ? t("apps.detail.disconnectUsers", { bots: nameList(users) })
              : t("apps.detail.disconnectNoUsers")}
          </p>
          <div className="flex flex-wrap gap-2">
            <Button
              variant="danger"
              busy={busy}
              onClick={() => void run("disconnect")}
              {...readOnlyProps}
            >
              {t("apps.detail.disconnectConfirm")}
            </Button>
            <Button variant="text" onClick={() => setConfirm(null)}>
              {t("apps.detail.disconnectKeep")}
            </Button>
          </div>
        </Callout>
      ) : confirm === "remove" ? (
        <Callout tone="danger" testId="app-remove-confirm">
          <p className="font-medium text-fg">{t("apps.detail.removeTitle", { name: app.name })}</p>
          <p>{t("apps.detail.removeBody")}</p>
          <div className="flex flex-wrap gap-2">
            <Button
              variant="danger"
              busy={busy}
              onClick={() => void run("remove")}
              {...readOnlyProps}
            >
              {t("apps.detail.removeConfirm")}
            </Button>
            <Button variant="text" onClick={() => setConfirm(null)}>
              {t("apps.detail.removeKeep")}
            </Button>
          </div>
        </Callout>
      ) : (
        <div className="flex flex-wrap gap-2">
          {linked ? (
            <Button
              variant="secondary"
              onClick={() => setConfirm("disconnect")}
              {...readOnlyProps}
              data-testid="app-disconnect-button"
            >
              {t("apps.detail.disconnect")}
            </Button>
          ) : null}
          {app.kind === "custom" ? (
            <Button
              variant="secondary"
              onClick={() => setConfirm("remove")}
              {...readOnlyProps}
              data-testid="app-remove-button"
            >
              {t("apps.detail.remove")}
            </Button>
          ) : null}
        </div>
      )}
      {error ? (
        <p role="alert" className="text-small text-danger">
          {error}
        </p>
      ) : null}
    </section>
  );
}
