import { SCREEN_LIMITS } from "@kivobot/contracts";
import { Switch } from "@kivobot/ui";
import { t } from "../../copy/en";
import { useBots } from "../../hooks";
import { SaveError } from "../settings/SaveError";
import { SettingsGroupCard, SettingsRow } from "../settings/SettingsRow";
import { useSave } from "../settings/useSave";
import { useScreenStatus } from "./hooks";

// Settings → Browser (M2, T42): the one switch that lets bots use a browser at all. Each bot
// has its own switch too, in its Screen tab.

export const BROWSER_ROWS = [t("screen.settings.title")];

/** Whether the cached Chromium is there, as the daemon reports it for any bot. */
function useAvailable(): boolean | null {
  const { bots } = useBots();
  const first = bots[0]?.id ?? "";
  const { status } = useScreenStatus(first);
  return first ? (status?.available ?? null) : null;
}

export function BrowserPane() {
  const s = useSave();
  const value = s.settings?.screen ?? false;
  const available = useAvailable();
  const limits = t("screen.settings.limits", {
    max: SCREEN_LIMITS.maxOpen,
    minutes: SCREEN_LIMITS.idleMs / 60_000,
  });
  return (
    <SettingsGroupCard title={t("screen.settings.group")} help={limits}>
      <SettingsRow
        title={t("screen.settings.title")}
        help={
          <>
            {t("screen.settings.help")}
            {available === false ? (
              <span className="mt-1 block text-warning" data-testid="browser-missing">
                {t("screen.settings.missing")}
              </span>
            ) : null}
          </>
        }
        changed={!s.readOnly && value}
        onReset={() => void s.save({ screen: false })}
        below={<SaveError error={s.error} onRetry={() => void s.retry()} />}
      >
        {({ controlId, helpId }) => (
          <Switch
            id={controlId}
            aria-describedby={helpId}
            checked={value}
            disabled={s.readOnly || available === false}
            data-testid="settings-screen"
            onCheckedChange={(on) => void s.save({ screen: on })}
          />
        )}
      </SettingsRow>
    </SettingsGroupCard>
  );
}
