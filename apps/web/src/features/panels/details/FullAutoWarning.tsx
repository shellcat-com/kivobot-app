import { Button, Dialog, Input } from "@kivobot/ui";
import { ShieldAlert } from "lucide-react";
import { useId, useState } from "react";
import { t } from "../../../copy/en";

/** The typed text confirms Full auto only when it is the bot's name, exactly. */
export function fullAutoConfirmed(typed: string, botName: string): boolean {
  return typed.trim() === botName.trim() && botName.trim().length > 0;
}

/**
 * The warning before Full auto is saved (master plan 4.6 and 5.2). It names the risk in
 * plain words and needs the bot's name typed to confirm. Esc or Cancel leaves the mode as
 * it was.
 */
export function FullAutoWarning(props: {
  open: boolean;
  botName: string;
  busy?: boolean;
  error?: string | null;
  onConfirm: () => void;
  onCancel: () => void;
}) {
  const [typed, setTyped] = useState("");
  const inputId = useId();
  const ok = fullAutoConfirmed(typed, props.botName);
  const close = () => {
    setTyped("");
    props.onCancel();
  };
  return (
    <Dialog
      open={props.open}
      onOpenChange={(open) => {
        if (!open) close();
      }}
      title={t("panels.fullAuto.title", { name: props.botName })}
      closeLabel={t("panels.cancel")}
      footer={
        <>
          <Button variant="secondary" onClick={close}>
            {t("panels.cancel")}
          </Button>
          <Button
            variant="danger"
            disabled={!ok}
            disabledReason={t("panels.fullAuto.mismatch")}
            busy={props.busy}
            onClick={props.onConfirm}
            data-testid="full-auto-warning-confirm"
          >
            {t("panels.fullAuto.confirm")}
          </Button>
        </>
      }
    >
      <div className="flex flex-col gap-3 text-body" data-testid="full-auto-warning">
        <div className="flex gap-3">
          <ShieldAlert
            className="mt-0.5 size-5 shrink-0 text-danger"
            strokeWidth={1.5}
            aria-hidden="true"
          />
          <div className="flex flex-col gap-2">
            <p>{t("panels.fullAuto.risk", { name: props.botName })}</p>
            <ul className="flex list-disc flex-col gap-1 pl-5 text-small text-muted">
              <li>{t("panels.fullAuto.riskFiles")}</li>
              <li>{t("panels.fullAuto.riskCommands")}</li>
              <li>{t("panels.fullAuto.riskNetwork")}</li>
            </ul>
            <p className="text-small text-muted">{t("panels.fullAuto.advice")}</p>
          </div>
        </div>
        <form
          className="flex flex-col gap-1.5"
          onSubmit={(e) => {
            e.preventDefault();
            if (ok && !props.busy) props.onConfirm();
          }}
        >
          <label htmlFor={inputId} className="text-caption font-medium text-muted">
            {t("panels.fullAuto.typeName", { name: props.botName })}
          </label>
          <Input
            id={inputId}
            value={typed}
            autoComplete="off"
            spellCheck={false}
            onChange={(e) => setTyped(e.target.value)}
            data-testid="full-auto-name"
          />
        </form>
        {props.error ? (
          <p role="alert" className="text-small text-danger">
            {props.error}
          </p>
        ) : null}
      </div>
    </Dialog>
  );
}
