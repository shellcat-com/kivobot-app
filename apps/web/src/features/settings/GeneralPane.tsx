import {
  PERMISSION_MODES,
  type PermissionMode,
  SETTINGS_LIMITS,
  type Settings,
} from "@kivobot/contracts";
import { Button, Dialog, Input, Select, Switch } from "@kivobot/ui";
import { TriangleAlert } from "lucide-react";
import { useEffect, useMemo, useState } from "react";
import { t } from "../../copy/en";
import { loginRows, StartAtLoginCard } from "./AppUpdates";
import { NumberStepper } from "./NumberStepper";
import { resetFor } from "./reset";
import { SaveError } from "./SaveError";
import { SettingsGroupCard, SettingsRow } from "./SettingsRow";
import { useSave } from "./useSave";

/** Row titles, for the search box. */
export const GENERAL_ROWS = [
  t("settings.general.name"),
  t("settings.general.timeZone"),
  t("settings.general.concurrent"),
  t("settings.general.keepAwake"),
  t("settings.general.runTimeout"),
  t("settings.general.routineTimeout"),
  t("settings.general.idleEngine"),
  t("settings.general.defaultMode"),
  t("settings.general.fullAuto"),
  ...loginRows(),
];

function timeZones(current: string): string[] {
  let zones: string[] = [];
  try {
    zones =
      (Intl as { supportedValuesOf?: (key: string) => string[] }).supportedValuesOf?.("timeZone") ??
      [];
  } catch {
    zones = [];
  }
  return zones.includes(current) ? zones : [current, ...zones];
}

function NameRow() {
  const s = useSave();
  const [draft, setDraft] = useState(s.settings?.userName ?? "");
  const saved = s.settings?.userName ?? "";
  useEffect(() => setDraft(saved), [saved]);
  const commit = () => {
    const next = draft.trim();
    if (next !== saved) void s.save({ userName: next });
  };
  return (
    <SettingsRow
      title={t("settings.general.name")}
      help={t("settings.general.nameHelp")}
      below={<SaveError error={s.error} onRetry={() => void s.retry()} />}
    >
      {({ controlId, helpId }) => (
        <Input
          id={controlId}
          aria-describedby={helpId}
          value={draft}
          maxLength={80}
          disabled={s.readOnly}
          placeholder={t("settings.general.namePlaceholder")}
          onChange={(e) => setDraft(e.target.value)}
          onBlur={commit}
          onKeyDown={(e) => {
            if (e.key === "Enter") commit();
          }}
          className="w-56!"
        />
      )}
    </SettingsRow>
  );
}

function TimeZoneRow() {
  const s = useSave();
  const current = s.settings?.timeZone ?? "UTC";
  const zones = useMemo(() => timeZones(current), [current]);
  return (
    <SettingsRow
      title={t("settings.general.timeZone")}
      help={t("settings.general.timeZoneHelp")}
      below={<SaveError error={s.error} onRetry={() => void s.retry()} />}
    >
      {({ controlId }) => (
        <Select
          id={controlId}
          value={current}
          disabled={s.readOnly}
          onValueChange={(timeZone) => void s.save({ timeZone })}
          options={zones.map((z) => ({ value: z, label: z.replace(/_/g, " ") }))}
          className="w-56!"
        />
      )}
    </SettingsRow>
  );
}

type NumberKey =
  | "maxConcurrentRuns"
  | "runTimeoutMinutes"
  | "routineTimeoutMinutes"
  | "idleEngineSeconds";

function NumberRow(props: {
  field: NumberKey;
  title: string;
  help: string;
  unit?: string;
  step?: number;
}) {
  const s = useSave();
  const range = SETTINGS_LIMITS[props.field];
  const value = s.settings?.[props.field] ?? range.min;
  const field = props.field;
  const reset = field === "maxConcurrentRuns" ? {} : resetFor(s, field);
  return (
    <SettingsRow
      title={props.title}
      help={props.help}
      {...reset}
      below={<SaveError error={s.error} onRetry={() => void s.retry()} />}
    >
      {({ controlId, helpId }) => (
        <NumberStepper
          id={controlId}
          describedBy={helpId}
          value={value}
          min={range.min}
          max={range.max}
          step={props.step}
          unit={props.unit}
          disabled={s.readOnly}
          onCommit={(n) => void s.save({ [props.field]: n } as Partial<Settings>)}
        />
      )}
    </SettingsRow>
  );
}

function KeepAwakeRow() {
  const s = useSave();
  return (
    <SettingsRow
      title={t("settings.general.keepAwake")}
      help={t("settings.general.keepAwakeHelp")}
      {...resetFor(s, "keepAwake")}
      below={<SaveError error={s.error} onRetry={() => void s.retry()} />}
    >
      {({ controlId, helpId }) => (
        <Switch
          id={controlId}
          aria-describedby={helpId}
          checked={s.settings?.keepAwake ?? false}
          disabled={s.readOnly}
          onCheckedChange={(keepAwake) => void s.save({ keepAwake })}
        />
      )}
    </SettingsRow>
  );
}

/** Full auto is chosen per bot, behind a warning (4.6), so it is never the default. */
export function defaultModeOptions() {
  return PERMISSION_MODES.map((mode: PermissionMode) => ({
    value: mode,
    label:
      mode === "full_auto"
        ? `${t(`settings.mode.${mode}`)} · ${t("settings.general.fullAutoPerBot")}`
        : t(`settings.mode.${mode}`),
    disabled: mode === "full_auto",
  }));
}

function DefaultModeRow() {
  const s = useSave();
  return (
    <SettingsRow
      title={t("settings.general.defaultMode")}
      help={t("settings.general.defaultModeHelp")}
      {...resetFor(s, "defaultPermissionMode")}
      below={<SaveError error={s.error} onRetry={() => void s.retry()} />}
    >
      {({ controlId }) => (
        <Select
          id={controlId}
          value={s.settings?.defaultPermissionMode ?? "ask"}
          disabled={s.readOnly}
          onValueChange={(mode) => void s.save({ defaultPermissionMode: mode as PermissionMode })}
          options={defaultModeOptions()}
          className="w-56!"
        />
      )}
    </SettingsRow>
  );
}

/** Retry on the Full auto row: turning it on always goes through the confirm again. */
export function fullAutoRetry(pending: { fullAutoAllowed?: boolean } | null): "confirm" | "retry" {
  return pending?.fullAutoAllowed === true ? "confirm" : "retry";
}

function FullAutoRow() {
  const s = useSave();
  const [confirming, setConfirming] = useState(false);
  const on = s.settings?.fullAutoAllowed ?? false;
  // Closing the confirm without allowing drops the failed "on", so nothing can send it later.
  const setOpen = (open: boolean) => {
    setConfirming(open);
    if (!open) s.clear();
  };
  return (
    <SettingsRow
      title={t("settings.general.fullAuto")}
      help={t("settings.general.fullAutoHelp")}
      below={
        <SaveError
          error={s.error}
          onRetry={() => {
            if (fullAutoRetry(s.pending()) === "confirm") setConfirming(true);
            else void s.retry();
          }}
        />
      }
    >
      {({ controlId, helpId }) => (
        <>
          <Switch
            id={controlId}
            aria-describedby={helpId}
            checked={on}
            disabled={s.readOnly}
            data-testid="full-auto-switch"
            onCheckedChange={(next) => {
              if (next) setConfirming(true);
              else void s.save({ fullAutoAllowed: false });
            }}
          />
          <Dialog
            open={confirming}
            onOpenChange={setOpen}
            title={t("settings.fullAutoConfirm.title")}
            closeLabel={t("settings.close")}
            footer={
              <>
                <Button variant="secondary" onClick={() => setOpen(false)}>
                  {t("settings.fullAutoConfirm.cancel")}
                </Button>
                <Button
                  variant="danger"
                  busy={s.busy}
                  data-testid="full-auto-confirm"
                  onClick={async () => {
                    if (await s.save({ fullAutoAllowed: true })) setConfirming(false);
                  }}
                >
                  {t("settings.fullAutoConfirm.submit")}
                </Button>
              </>
            }
          >
            <div className="flex gap-3 text-body">
              <TriangleAlert
                className="mt-0.5 size-5 shrink-0 text-danger"
                strokeWidth={1.5}
                aria-hidden="true"
              />
              <div className="flex flex-col gap-2">
                <p>{t("settings.fullAutoConfirm.body")}</p>
                <p className="text-small text-muted">{t("settings.fullAutoConfirm.after")}</p>
                {s.error ? <p className="text-small text-danger">{s.error}</p> : null}
              </div>
            </div>
          </Dialog>
        </>
      )}
    </SettingsRow>
  );
}

/**
 * General: name, time zone, runs at once, keep awake, time limits, default mode, Full auto,
 * and (in the Mac app) start at login.
 */
export function GeneralPane() {
  return (
    <div className="flex flex-col gap-6">
      <SettingsGroupCard title={t("settings.general.you")}>
        <NameRow />
        <TimeZoneRow />
      </SettingsGroupCard>
      <SettingsGroupCard title={t("settings.general.running")}>
        <NumberRow
          field="maxConcurrentRuns"
          title={t("settings.general.concurrent")}
          help={t("settings.general.concurrentHelp")}
        />
        <KeepAwakeRow />
        <NumberRow
          field="runTimeoutMinutes"
          title={t("settings.general.runTimeout")}
          help={t("settings.general.runTimeoutHelp")}
          unit={t("settings.unit.minutes")}
        />
        <NumberRow
          field="routineTimeoutMinutes"
          title={t("settings.general.routineTimeout")}
          help={t("settings.general.routineTimeoutHelp")}
          unit={t("settings.unit.minutes")}
        />
        <NumberRow
          field="idleEngineSeconds"
          title={t("settings.general.idleEngine")}
          help={t("settings.general.idleEngineHelp")}
          unit={t("settings.unit.seconds")}
          step={30}
        />
      </SettingsGroupCard>
      <SettingsGroupCard title={t("settings.general.safety")}>
        <DefaultModeRow />
        <FullAutoRow />
      </SettingsGroupCard>
      <StartAtLoginCard />
    </div>
  );
}
