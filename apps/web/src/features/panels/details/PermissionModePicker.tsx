import { PERMISSION_MODES, type PermissionMode } from "@kivobot/contracts";
import { Button, cn } from "@kivobot/ui";
import { ShieldAlert } from "lucide-react";
import { useId, useState } from "react";
import { t } from "../../../copy/en";
import { shell } from "../../shell/store";
import { reasonOf } from "../logic/words";
import { SaveLine, useSave } from "../parts";
import { FullAutoWarning } from "./FullAutoWarning";

/** Whether a mode can be picked, and why not. */
export function modeAvailability(
  mode: PermissionMode,
  fullAutoAllowed: boolean,
): { enabled: boolean; reason: string | null } {
  if (mode === "full_auto" && !fullAutoAllowed) {
    return { enabled: false, reason: t("panels.modes.fullAutoOff") };
  }
  return { enabled: true, reason: null };
}

/**
 * The four permission modes, one line each (master plan 4.6). Arrow keys move between them.
 * Full auto is offered only when Settings allows it, and then needs the typed confirmation
 * in `FullAutoWarning` before it is saved. Without the setting it is disabled with the reason.
 */
export function PermissionModePicker(props: {
  botName: string;
  value: PermissionMode;
  fullAutoAllowed: boolean;
  disabled?: boolean;
  onChange: (mode: PermissionMode) => Promise<unknown>;
}) {
  const name = useId();
  const { save, run, retry } = useSave();
  const [warning, setWarning] = useState(false);
  const [warningBusy, setWarningBusy] = useState(false);
  const [warningError, setWarningError] = useState<string | null>(null);

  const pick = (mode: PermissionMode) => {
    if (mode === props.value || props.disabled) return;
    if (!modeAvailability(mode, props.fullAutoAllowed).enabled) return;
    if (mode === "full_auto") {
      setWarningError(null);
      setWarning(true);
      return;
    }
    void run(() => props.onChange(mode));
  };

  const confirmFullAuto = async () => {
    setWarningBusy(true);
    setWarningError(null);
    try {
      await props.onChange("full_auto");
      setWarning(false);
    } catch (e) {
      setWarningError(t("panels.couldNotSave", { reason: reasonOf(e) }));
    } finally {
      setWarningBusy(false);
    }
  };

  return (
    <div className="flex flex-col gap-2">
      <div
        role="radiogroup"
        aria-label={t("panels.modes.label")}
        className="flex flex-col gap-1"
        data-testid="mode-picker"
      >
        {PERMISSION_MODES.map((mode) => {
          const { enabled, reason } = modeAvailability(mode, props.fullAutoAllowed);
          const checked = props.value === mode;
          const id = `${name}-${mode}`;
          const inert = !enabled || props.disabled;
          return (
            <label
              key={mode}
              htmlFor={id}
              data-testid={`mode-${mode}`}
              className={cn(
                "flex gap-3 rounded-card px-3 py-2",
                checked ? "bg-surface-2" : "hover:bg-surface-2",
                inert ? "cursor-not-allowed" : "cursor-pointer",
              )}
            >
              <input
                type="radio"
                id={id}
                name={name}
                value={mode}
                checked={checked}
                disabled={inert}
                aria-describedby={`${id}-help`}
                onChange={() => pick(mode)}
                className="mt-1 size-4 shrink-0 accent-(--accent)"
              />
              <span className={cn("flex min-w-0 flex-col", inert && !checked ? "opacity-60" : "")}>
                <span className="flex items-center gap-1.5 text-body font-medium">
                  {mode === "full_auto" ? (
                    <ShieldAlert
                      className="size-4 text-danger"
                      strokeWidth={1.5}
                      aria-hidden="true"
                    />
                  ) : null}
                  {t(`panels.modes.${mode}`)}
                </span>
                <span id={`${id}-help`} className="text-small text-muted">
                  {t(`panels.modes.${mode}Help`)}
                  {reason ? ` ${reason}` : ""}
                </span>
              </span>
            </label>
          );
        })}
      </div>
      {!props.fullAutoAllowed ? (
        <div>
          <Button variant="text" onClick={() => shell().openSettings("general")}>
            {t("panels.modes.openSettings")}
          </Button>
        </div>
      ) : null}
      {props.value === "full_auto" ? (
        <p className="flex items-center gap-1.5 text-small text-danger" data-testid="full-auto-on">
          <ShieldAlert className="size-4" strokeWidth={1.5} aria-hidden="true" />
          {t("panels.modes.fullAutoOn", { name: props.botName })}
        </p>
      ) : null}
      <SaveLine save={save} onRetry={retry} />
      {warning ? (
        <FullAutoWarning
          open
          botName={props.botName}
          busy={warningBusy}
          error={warningError}
          onConfirm={() => void confirmFullAuto()}
          onCancel={() => setWarning(false)}
        />
      ) : null}
    </div>
  );
}
