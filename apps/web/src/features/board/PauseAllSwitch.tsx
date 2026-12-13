import { Switch } from "@kivobot/ui";
import { Pause } from "lucide-react";
import { useId, useState } from "react";
import { call } from "../../client/rpc";
import { t } from "../../copy/en";
import { useAppStore } from "../../hooks";
import { shell } from "../shell/store";

/** Turns Pause all on or off (`settings.paused`, master plan 4.5). */
export function setPausedAll(paused: boolean): Promise<void> {
  return call("app.setSettings", { paused }).then(
    () => undefined,
    (e: unknown) => {
      shell().notify(
        t("board.couldNotPause", { reason: e instanceof Error ? e.message : String(e) }),
      );
    },
  );
}

/** The Pause all switch in the board's header. */
export function PauseAllSwitch(props: { disabled?: boolean }) {
  const paused = useAppStore((s) => s.settings?.paused ?? false);
  const [busy, setBusy] = useState(false);
  const labelId = useId();
  const helpId = useId();
  return (
    <div className="flex items-center gap-2">
      <Switch
        checked={paused}
        disabled={props.disabled || busy}
        aria-labelledby={labelId}
        aria-describedby={helpId}
        onCheckedChange={(next) => {
          setBusy(true);
          void setPausedAll(next).finally(() => setBusy(false));
        }}
        data-testid="pause-all"
      />
      <span id={labelId} className="text-body font-medium text-fg">
        {t("board.pauseAll")}
      </span>
      <span id={helpId} className="sr-only">
        {t("board.pauseAllHelp")}
      </span>
    </div>
  );
}

/**
 * A small "Paused" mark for the roster header, so the user cannot forget Pause all is on.
 * Renders nothing while it is off. register.ts puts it in the shell's rosterHeaderMark slot.
 */
export function PausedMark() {
  const paused = useAppStore((s) => s.settings?.paused ?? false);
  if (!paused) return null;
  return (
    <span
      role="status"
      aria-label={t("board.pausedMarkLabel")}
      data-testid="paused-mark"
      className="inline-flex h-5 items-center gap-1 rounded-full bg-surface-3 px-2 text-caption font-medium text-warning"
    >
      <Pause className="size-3" strokeWidth={2} aria-hidden="true" />
      {t("board.pausedMark")}
    </span>
  );
}
