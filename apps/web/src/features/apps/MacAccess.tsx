import type { AppInfo, MacAccess } from "@kivobot/contracts";
import { Button } from "@kivobot/ui";
import { Info, ShieldAlert } from "lucide-react";
import { useId, useState } from "react";
import { t } from "../../copy/en";

// How KivoBot reaches Calendar and Reminders (T44): the path in use, the macOS prompt for
// KivoBot Calendar helper, and the refused state with a button to System Settings.

type HelperApp = AppInfo & { access: MacAccess };

/** Calendar or Reminders with what the daemon says about its path. */
export function hasMacAccess(app: AppInfo): app is HelperApp {
  return app.kind === "mac" && app.access !== undefined;
}

function words(app: AppInfo) {
  const key = app.id === "reminders" ? "reminders" : "calendar";
  return { data: t(`macAccess.data.${key}`), page: t(`macAccess.page.${key}`) };
}

/** The path in use, for the Server section. */
export function MacAccessPath(props: { app: HelperApp }) {
  const { app } = props;
  const { path, fallback } = app.access;
  return (
    <div className="flex flex-col gap-1" data-testid="app-mac-path" data-path={path}>
      <p className="text-small font-medium">{t("macAccess.heading", { name: app.name })}</p>
      <p className="text-small">{t(`macAccess.path.${path}`)}</p>
      {fallback ? (
        <p className="text-small text-muted" data-testid="app-mac-fallback">
          {t(`macAccess.fallback.${fallback}`, { name: app.name })}
        </p>
      ) : null}
    </div>
  );
}

/** Before Connect on the helper's path: macOS asks about the helper, not Terminal. */
export function MacAccessPrompt(props: { app: HelperApp }) {
  const { app } = props;
  const { data, page } = words(app);
  return (
    <div
      className="flex items-start gap-2 rounded-card bg-surface-2 p-3 text-small"
      data-testid="app-mac-notice"
    >
      <Info className="mt-0.5 size-4 shrink-0 text-muted" strokeWidth={1.5} aria-hidden="true" />
      <div className="flex min-w-0 flex-1 flex-col gap-2">
        <p className="font-medium text-fg">{t("macAccess.prompt.title")}</p>
        <p>{t("macAccess.prompt.body", { name: app.name, data })}</p>
        <p className="text-muted">{t("macAccess.prompt.later", { page })}</p>
      </div>
    </div>
  );
}

/** macOS refused the helper: the steps, and a button that opens the right settings page. */
export function MacAccessDenied(props: { app: HelperApp }) {
  const { app } = props;
  const { data, page } = words(app);
  const titleId = useId();
  const [openFailed, setOpenFailed] = useState(false);
  const [busy, setBusy] = useState(false);
  return (
    <section
      aria-labelledby={titleId}
      className="flex flex-col gap-2 rounded-card border-l-4 border-warning bg-surface-2 p-3"
      data-testid="app-mac-denied"
    >
      <div className="flex items-start gap-2">
        <ShieldAlert
          className="mt-0.5 size-4 shrink-0 text-warning"
          strokeWidth={1.5}
          aria-hidden="true"
        />
        <div className="flex min-w-0 flex-1 flex-col gap-1">
          <h4 id={titleId} className="text-body font-semibold">
            {t("macAccess.denied.title", { data })}
          </h4>
          <p className="text-small">
            {t("macAccess.denied.body", { page })}{" "}
            {app.state === "connected"
              ? t("macAccess.denied.thenAsk")
              : t("macAccess.denied.thenConnect")}
          </p>
          {openFailed ? (
            <p className="text-small text-danger" role="alert">
              {t("macAccess.denied.couldNotOpen")}
            </p>
          ) : null}
        </div>
      </div>
      <div>
        <Button
          variant="secondary"
          busy={busy}
          data-testid="app-open-privacy-settings"
          onClick={async () => {
            setBusy(true);
            const ok = await openPrivacySettings(app.id);
            setBusy(false);
            setOpenFailed(!ok);
          }}
        >
          {t("macAccess.denied.open")}
        </Button>
      </div>
    </section>
  );
}

/** Asks the daemon to open System Settings at Calendars or Reminders. */
export async function openPrivacySettings(appId: string): Promise<boolean> {
  const res = await fetch(`/apps/${encodeURIComponent(appId)}/privacy-settings`, {
    method: "POST",
    credentials: "same-origin",
  }).catch(() => null);
  return res?.ok === true;
}
