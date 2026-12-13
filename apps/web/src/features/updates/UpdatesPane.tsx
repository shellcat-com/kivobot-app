import { Switch } from "@kivobot/ui";
import { useEffect } from "react";
import { t } from "../../copy/en";
import { useConnectionStatus } from "../../hooks";
import { SaveError } from "../settings/SaveError";
import { SettingsGroupCard, SettingsRow } from "../settings/SettingsRow";
import { useSave } from "../settings/useSave";
import { loadUpdates } from "./store";
import { UpdateList, UpdatesFooter } from "./UpdateList";

/** Row titles, for the Settings search box. */
export const UPDATES_ROWS = [t("agentUpdates.pane.dailyTitle"), t("agentUpdates.pane.programs")];

function DailyCheckRow() {
  const s = useSave();
  const on = s.settings?.updates.dailyCheck ?? true;
  return (
    <SettingsRow
      title={t("agentUpdates.pane.dailyTitle")}
      help={t("agentUpdates.pane.dailyHelp")}
      changed={!s.readOnly && !on}
      onReset={() => void s.save({ updates: { dailyCheck: true } })}
      below={<SaveError error={s.error} onRetry={() => void s.retry()} />}
    >
      {({ controlId, helpId }) => (
        <Switch
          id={controlId}
          aria-describedby={helpId}
          checked={on}
          disabled={s.readOnly}
          data-testid="updates-daily"
          onCheckedChange={(next) => void s.save({ updates: { dailyCheck: next } })}
        />
      )}
    </SettingsRow>
  );
}

/** Settings → Updates: the dialog's rows, and the daily check switch. */
export function UpdatesPane() {
  const { connection } = useConnectionStatus();
  useEffect(() => {
    if (connection === "open") void loadUpdates();
  }, [connection]);
  return (
    <div className="flex flex-col gap-6" data-testid="updates-pane">
      <SettingsGroupCard title={t("agentUpdates.title")}>
        <DailyCheckRow />
      </SettingsGroupCard>
      <section className="flex flex-col gap-2.5" aria-labelledby="updates-programs-title">
        <h3 id="updates-programs-title" className="px-1 text-section font-semibold">
          {t("agentUpdates.pane.programs")}
        </h3>
        <UpdateList />
        <div className="flex px-1">
          <UpdatesFooter />
        </div>
      </section>
    </div>
  );
}
