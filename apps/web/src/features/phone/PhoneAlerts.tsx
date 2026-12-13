import { Button } from "@kivobot/ui";
import { Smartphone } from "lucide-react";
import { useEffect, useState } from "react";
import { t } from "../../copy/en";
import { onPhoneListener, type PhoneAlert, PhoneRequestError, phoneApi } from "./api";

// The Mac's banner for phone access (T54). Phone access lets another device use KivoBot, and
// a program on this Mac could turn it on without the user. So each time it is turned on, and
// each time a phone pairs, the daemon keeps an alert until the user dismisses it. This shows
// each one as a banner above the app, with the way to undo it. Only the Mac's own page
// shows it: a phone has no say over phone access.
//
// The banner is the second notice, not the first. The daemon itself sends a macOS
// notification the moment the thing happens, with no page open. Dismissing a banner here
// takes nothing back that was already sent.

const POLL_MS = 5_000;

function nameOf(alert: PhoneAlert): string {
  return alert.name ?? t("phone.page.defaultName");
}

/** What happened: "A phone was paired: Alex's iPhone." */
export function alertText(alert: PhoneAlert): string {
  return alert.kind === "paired"
    ? t("phone.alerts.paired", { name: nameOf(alert) })
    : t("phone.alerts.turnedOn");
}

/** The button that undoes it: "Revoke" or "Turn off". */
export function alertAction(alert: PhoneAlert): string {
  return alert.kind === "paired" ? t("phone.alerts.revoke") : t("phone.alerts.turnOff");
}

export function PhoneAlerts() {
  const [alerts, setAlerts] = useState<PhoneAlert[]>([]);
  const [busy, setBusy] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const mac = typeof window !== "undefined" && !onPhoneListener();

  useEffect(() => {
    if (!mac) return;
    let stopped = false;
    const refresh = () => {
      if (document.visibilityState === "hidden") return;
      phoneApi.alerts().then(
        (next) => {
          if (!stopped) setAlerts(next);
        },
        () => {
          // Not signed in yet, or the daemon is away: the next round asks again.
        },
      );
    };
    refresh();
    const timer = setInterval(refresh, POLL_MS);
    document.addEventListener("visibilitychange", refresh);
    return () => {
      stopped = true;
      clearInterval(timer);
      document.removeEventListener("visibilitychange", refresh);
    };
  }, [mac]);

  if (!mac || alerts.length === 0) return null;

  const run = async (alert: PhoneAlert, undo: boolean) => {
    setBusy(alert.id);
    setError(null);
    try {
      if (undo && alert.kind === "paired" && alert.deviceId) {
        await phoneApi.revoke(alert.deviceId);
      } else if (undo && alert.kind === "turned_on") {
        await phoneApi.setEnabled(false);
      }
      setAlerts(await phoneApi.dismissAlert(alert.id));
    } catch (e) {
      // A phone that is already revoked has no alert left to act on.
      if (e instanceof PhoneRequestError && e.status === 404) setAlerts(await phoneApi.alerts());
      else setError(e instanceof Error ? e.message : String(e));
    } finally {
      setBusy(null);
    }
  };

  return (
    <section
      aria-label={t("phone.alerts.label")}
      data-testid="phone-alerts"
      className="flex shrink-0 flex-col border-b border-border bg-surface-2 text-small"
    >
      {alerts.map((alert) => (
        <div
          key={alert.id}
          role="status"
          data-testid={`phone-alert-${alert.kind}`}
          className="flex flex-wrap items-center gap-x-3 gap-y-1 px-4 py-2"
        >
          <Smartphone
            className="size-4 shrink-0 text-warning"
            strokeWidth={1.5}
            aria-hidden="true"
          />
          <span className="min-w-0 flex-1 basis-48 text-fg">
            <span className="font-medium">{alertText(alert)}</span>{" "}
            <span className="text-muted">{t("phone.alerts.notYou")}</span>
          </span>
          <Button
            variant="secondary"
            busy={busy === alert.id}
            aria-label={
              alert.kind === "paired"
                ? t("phone.alerts.revokeLabel", { name: nameOf(alert) })
                : t("phone.alerts.turnOffLabel")
            }
            data-testid="phone-alert-undo"
            onClick={() => void run(alert, true)}
          >
            {alertAction(alert)}
          </Button>
          <Button
            variant="text"
            disabled={busy === alert.id}
            aria-label={t("phone.alerts.dismissLabel", { alert: alertText(alert) })}
            data-testid="phone-alert-dismiss"
            onClick={() => void run(alert, false)}
          >
            {t("phone.alerts.dismiss")}
          </Button>
        </div>
      ))}
      {error ? (
        <p role="alert" className="px-4 pb-2 text-danger">
          {t("phone.alerts.failed", { reason: error })}
        </p>
      ) : null}
    </section>
  );
}
