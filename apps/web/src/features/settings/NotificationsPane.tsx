import type { NotificationPrefs } from "@kivobot/contracts";
import { DEFAULT_NOTIFICATIONS } from "@kivobot/contracts";
import { Button, StatusDot, Switch } from "@kivobot/ui";
import { useEffect, useState } from "react";
import { t } from "../../copy/en";
import {
  hasNativeNotifier,
  notifyTest,
  type PermissionState,
  permissionState,
  requestPermission,
} from "../notify";
import { SaveError } from "./SaveError";
import { SettingsGroupCard, SettingsRow } from "./SettingsRow";
import { useSave } from "./useSave";

/** Row titles, for the search box. */
export const NOTIFICATIONS_ROWS = [
  t("notify.pane.finished"),
  t("notify.pane.needsYou"),
  t("notify.pane.failed"),
  t("notify.pane.test"),
  t("notify.pane.permission"),
];

const SWITCHES: Array<{ key: keyof NotificationPrefs; title: string; help: string }> = [
  { key: "finished", title: t("notify.pane.finished"), help: t("notify.pane.finishedHelp") },
  { key: "needsYou", title: t("notify.pane.needsYou"), help: t("notify.pane.needsYouHelp") },
  { key: "failed", title: t("notify.pane.failed"), help: t("notify.pane.failedHelp") },
];

/** The browser's permission, kept current: the user may change it in another tab. */
function usePermission(): [PermissionState, (p: PermissionState) => void] {
  const [state, setState] = useState<PermissionState>(() => permissionState());
  useEffect(() => {
    const check = () => setState(permissionState());
    window.addEventListener("focus", check);
    document.addEventListener("visibilitychange", check);
    return () => {
      window.removeEventListener("focus", check);
      document.removeEventListener("visibilitychange", check);
    };
  }, []);
  return [state, setState];
}

function PrefRow(props: { pref: (typeof SWITCHES)[number]; onTurnedOn: () => void }) {
  const s = useSave();
  const { key, title, help } = props.pref;
  const value = s.settings?.notifications[key] ?? DEFAULT_NOTIFICATIONS[key];
  return (
    <SettingsRow
      title={title}
      help={help}
      changed={!s.readOnly && value !== DEFAULT_NOTIFICATIONS[key]}
      onReset={() => void s.save({ notifications: { [key]: DEFAULT_NOTIFICATIONS[key] } })}
      below={<SaveError error={s.error} onRetry={() => void s.retry()} />}
    >
      {({ controlId, helpId }) => (
        <Switch
          id={controlId}
          aria-describedby={helpId}
          checked={value}
          disabled={s.readOnly}
          data-testid={`notify-${key}`}
          onCheckedChange={(on) => {
            void s.save({ notifications: { [key]: on } });
            // The browser asks the first time the user turns one on, never on load.
            if (on) props.onTurnedOn();
          }}
        />
      )}
    </SettingsRow>
  );
}

function PermissionRow(props: { state: PermissionState; onAsk: () => void }) {
  const native = hasNativeNotifier();
  const { state } = props;
  const tone =
    native || state === "granted" ? "success" : state === "denied" ? "danger" : "neutral";
  const words = native
    ? t("notify.pane.native")
    : state === "granted"
      ? t("notify.pane.granted")
      : state === "denied"
        ? t("notify.pane.denied")
        : state === "unsupported"
          ? t("notify.pane.unsupported")
          : t("notify.pane.notAsked");
  return (
    <SettingsRow
      plain
      title={t("notify.pane.permission")}
      help={
        <span className="flex flex-col gap-1" data-testid="notify-permission">
          <StatusDot tone={tone} label={words} className="text-small text-muted" />
          {!native && state === "denied" ? <span>{t("notify.pane.deniedFix")}</span> : null}
        </span>
      }
    >
      {!native && state === "default" ? (
        <Button variant="secondary" onClick={props.onAsk}>
          {t("notify.pane.ask")}
        </Button>
      ) : null}
    </SettingsRow>
  );
}

function TestRow(props: { onAsk: () => Promise<PermissionState> }) {
  const [result, setResult] = useState<"sent" | "blocked" | null>(null);
  const [busy, setBusy] = useState(false);
  return (
    <SettingsRow
      plain
      title={t("notify.pane.test")}
      help={t("notify.pane.testHelp")}
      below={
        result ? (
          <p
            role="status"
            className={result === "sent" ? "text-small text-muted" : "text-small text-danger"}
            data-testid="notify-test-result"
          >
            {result === "sent" ? t("notify.pane.testSent") : t("notify.pane.testBlocked")}
          </p>
        ) : null
      }
    >
      <Button
        variant="secondary"
        busy={busy}
        data-testid="notify-test"
        onClick={async () => {
          setBusy(true);
          try {
            if (!hasNativeNotifier()) await props.onAsk();
            const sent = await notifyTest({
              kind: "finished",
              botId: "",
              title: t("notify.test.title"),
              body: t("notify.test.body"),
            });
            setResult(sent ? "sent" : "blocked");
          } finally {
            setBusy(false);
          }
        }}
      >
        {t("notify.pane.testSend")}
      </Button>
    </SettingsRow>
  );
}

/** Notifications: three switches, a test, and the browser's permission in words. */
export function NotificationsPane() {
  const [permission, setPermission] = usePermission();
  const ask = async () => {
    const next = await requestPermission();
    setPermission(next);
    return next;
  };
  return (
    <div className="flex flex-col gap-6">
      <SettingsGroupCard title={t("notify.pane.when")} help={t("notify.pane.whenHelp")}>
        {SWITCHES.map((pref) => (
          <PrefRow key={pref.key} pref={pref} onTurnedOn={() => void ask()} />
        ))}
      </SettingsGroupCard>
      <SettingsGroupCard title={t("notify.pane.browser")}>
        <PermissionRow state={permission} onAsk={() => void ask()} />
        <TestRow onAsk={ask} />
      </SettingsGroupCard>
    </div>
  );
}
