import { Button, Switch } from "@kivobot/ui";
import { useCallback, useEffect, useState } from "react";
import { t } from "../../copy/en";
import {
  type AppControls,
  desktopControls,
  type LoginStatus,
  percent,
  type UpdateStatus,
} from "../desktop/appControls";
import { ago } from "../shell/time";
import { SettingsGroupCard, SettingsRow } from "./SettingsRow";

// Settings → About: updates. Settings → General: start at login. Both only in the Mac app
// (T57); in a browser tab they render nothing.

export function updateRows(inApp = desktopControls() !== null): string[] {
  return inApp ? [t("updates.check"), t("updates.automatic")] : [];
}

export function loginRows(inApp = desktopControls() !== null): string[] {
  return inApp ? [t("updates.login.title")] : [];
}

/** The one line under "Check for updates". */
export function updateLine(s: UpdateStatus, now = Date.now()): string {
  if (s.blocked === "translocated") return t("updates.status.translocated");
  if (!s.address) return t("updates.status.noAddress");
  const next = s.available ?? s.version;
  switch (s.state) {
    case "checking":
      return t("updates.status.checking");
    case "available":
      return t("updates.status.available", { version: next });
    case "downloading": {
      const done = percent(s.received, s.total);
      return done
        ? t("updates.status.downloading", { version: next, percent: done })
        : t("updates.status.downloadingPlain", { version: next });
    }
    case "ready":
      return t("updates.status.ready", { version: next });
    case "failed":
      return s.error ?? t("updates.failed");
    case "upToDate":
    case "idle": {
      const base =
        s.state === "upToDate"
          ? t("updates.status.upToDate", { version: s.version })
          : t("updates.status.idle", { version: s.version });
      const when = s.checkedAt ? ago(new Date(s.checkedAt).toISOString(), now) : null;
      return when ? `${base} ${t("updates.checked", { time: when })}` : base;
    }
  }
}

function useControls(): AppControls | null {
  const [controls] = useState(desktopControls);
  return controls;
}

export function UpdatesCardIn({
  controls,
  initial = null,
}: {
  controls: AppControls;
  initial?: UpdateStatus | null;
}) {
  const [status, setStatus] = useState<UpdateStatus | null>(initial);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  const refresh = useCallback(async () => {
    try {
      setStatus(await controls.updates());
    } catch (e) {
      setError(String(e));
    }
  }, [controls]);

  useEffect(() => {
    void refresh();
  }, [refresh]);

  // While a check or a download runs, read the progress.
  const moving = status?.state === "checking" || status?.state === "downloading";
  useEffect(() => {
    if (!moving) return;
    const timer = setInterval(() => void refresh(), 500);
    return () => clearInterval(timer);
  }, [moving, refresh]);

  const run = async (action: () => Promise<UpdateStatus | undefined>) => {
    setBusy(true);
    setError(null);
    try {
      const next = await action();
      if (next) setStatus(next);
    } catch (e) {
      setError(String(e));
    } finally {
      setBusy(false);
    }
  };

  if (!status) return null;
  const off = !status.address || status.blocked !== null;
  const action =
    status.state === "available" ? (
      <Button
        variant="primary"
        busy={busy}
        disabled={off}
        data-testid="update-install"
        onClick={() => void run(() => controls.install())}
      >
        {t("updates.install")}
      </Button>
    ) : status.state === "ready" ? (
      <Button
        variant="primary"
        busy={busy}
        data-testid="update-restart"
        onClick={() =>
          void run(async () => {
            await controls.restart();
            return undefined;
          })
        }
      >
        {t("updates.restart")}
      </Button>
    ) : (
      <Button
        busy={busy || moving}
        disabled={off}
        data-testid="update-check"
        onClick={() => void run(() => controls.check())}
      >
        {t("updates.checkNow")}
      </Button>
    );

  return (
    <SettingsGroupCard title={t("updates.group")}>
      <SettingsRow
        plain
        title={t("updates.check")}
        help={<span aria-live="polite">{updateLine(status)}</span>}
        below={error ? <p className="text-small text-danger">{t("updates.failed")}</p> : null}
      >
        {action}
      </SettingsRow>
      <SettingsRow
        title={t("updates.automatic")}
        help={status.address ? t("updates.automaticHelp") : t("updates.automaticOff")}
      >
        {({ controlId, helpId }) => (
          <Switch
            id={controlId}
            aria-describedby={helpId}
            checked={status.automatic}
            disabled={off}
            data-testid="update-automatic"
            onCheckedChange={(on) => void run(() => controls.setAutomatic(on))}
          />
        )}
      </SettingsRow>
    </SettingsGroupCard>
  );
}

/** The Updates card. Nothing in a browser tab. */
export function UpdatesCard() {
  const controls = useControls();
  return controls ? <UpdatesCardIn controls={controls} /> : null;
}

function loginHelp(s: LoginStatus): string {
  if (s.available || s.reason === null) return t("updates.login.help");
  return t(`updates.login.${s.reason}`);
}

export function StartAtLoginIn({
  controls,
  initial = null,
}: {
  controls: AppControls;
  initial?: LoginStatus | null;
}) {
  const [status, setStatus] = useState<LoginStatus | null>(initial);
  const [failed, setFailed] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    controls
      .login()
      .then(setStatus)
      .catch((e: unknown) => setFailed(String(e)));
  }, [controls]);

  if (!status) return null;
  return (
    <SettingsGroupCard title={t("updates.login.group")}>
      <SettingsRow
        title={t("updates.login.title")}
        help={loginHelp(status)}
        below={failed ? <p className="text-small text-danger">{failed}</p> : null}
      >
        {({ controlId, helpId }) => (
          <Switch
            id={controlId}
            aria-describedby={helpId}
            checked={status.enabled}
            disabled={busy || (!status.available && !status.enabled)}
            data-testid="start-at-login"
            onCheckedChange={async (on) => {
              setBusy(true);
              setFailed(null);
              try {
                setStatus(await controls.setLogin(on));
              } catch (e) {
                setFailed(String(e));
              } finally {
                setBusy(false);
              }
            }}
          />
        )}
      </SettingsRow>
    </SettingsGroupCard>
  );
}

/** The start-at-login card. Nothing in a browser tab. */
export function StartAtLoginCard() {
  const controls = useControls();
  return controls ? <StartAtLoginIn controls={controls} /> : null;
}
