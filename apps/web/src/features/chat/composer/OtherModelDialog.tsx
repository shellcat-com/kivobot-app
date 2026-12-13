import type { Bot, Connection, OtherModelChoice } from "@kivobot/contracts";
import { Button, Dialog } from "@kivobot/ui";
import { ArrowLeftRight, MessageSquareShare } from "lucide-react";
import { useEffect, useId, useState } from "react";
import { t } from "../../../copy/en";
import { providerName } from "../../connections";

// The question the model picker asks once when the user picks a model of another provider
// (T33): switch the bot there, send only the next message there, or cancel. "Don't ask again"
// saves the answer for this bot.

export function OtherModelDialog(props: {
  bot: Bot;
  current: Connection | null;
  target: { connection: Connection; modelLabel: string } | null;
  /** The bot has a run going, so it cannot switch now. */
  working: boolean;
  busy: boolean;
  error: string | null;
  onChoose(choice: OtherModelChoice, remember: boolean): void;
  onCancel(): void;
}) {
  const { bot, target } = props;
  const [remember, setRemember] = useState(false);
  const rememberId = useId();
  // Each question starts unticked: a Cancel, or a new model, forgets the last tick.
  const open = target !== null;
  useEffect(() => {
    if (!open) setRemember(false);
  }, [open]);
  const vars = target
    ? {
        bot: bot.name,
        model: target.modelLabel,
        provider: providerName(target.connection),
        current: props.current ? providerName(props.current) : "",
      }
    : { bot: bot.name, model: "", provider: "", current: "" };

  return (
    <Dialog
      open={target !== null}
      onOpenChange={(open) => {
        if (!open && !props.busy) props.onCancel();
      }}
      dismissible={!props.busy}
      title={t("picker.ask.title", vars)}
      description={t("picker.ask.body", vars)}
      closeLabel={t("picker.ask.cancel")}
      footer={
        <>
          <Button variant="text" onClick={props.onCancel} disabled={props.busy}>
            {t("picker.ask.cancel")}
          </Button>
          <Button
            data-testid="picker-ask-once"
            disabled={props.busy}
            onClick={() => props.onChoose("once", remember)}
          >
            {t("picker.ask.once")}
          </Button>
          <Button
            variant="primary"
            data-testid="picker-switch"
            busy={props.busy}
            disabled={props.working}
            disabledReason={t("picker.workingReason", { bot: bot.name })}
            onClick={() => props.onChoose("switch", remember)}
          >
            {t("picker.ask.switch")}
          </Button>
        </>
      }
    >
      <div className="flex flex-col gap-4 text-body" data-testid="picker-ask">
        <p className="flex gap-3">
          <ArrowLeftRight
            className="mt-0.5 size-4 shrink-0 text-muted"
            strokeWidth={1.5}
            aria-hidden="true"
          />
          <span>
            <span className="font-medium">{t("picker.ask.switchTitle")}. </span>
            {t("picker.ask.switchBody", vars)}
          </span>
        </p>
        <p className="flex gap-3">
          <MessageSquareShare
            className="mt-0.5 size-4 shrink-0 text-muted"
            strokeWidth={1.5}
            aria-hidden="true"
          />
          <span>
            <span className="font-medium">{t("picker.ask.onceTitle")}. </span>
            {t("picker.ask.onceBody", vars)}
          </span>
        </p>
        <label htmlFor={rememberId} className="flex items-center gap-2 text-small">
          <input
            id={rememberId}
            type="checkbox"
            data-testid="picker-remember"
            checked={remember}
            disabled={props.busy}
            onChange={(e) => setRemember(e.target.checked)}
            className="size-4 accent-(--accent)"
          />
          {t("picker.ask.remember")}
        </label>
        {props.busy ? (
          <p role="status" className="text-small text-muted">
            {t("picker.ask.busy")}
          </p>
        ) : null}
        {props.error ? (
          <p role="alert" className="text-small text-danger">
            {props.error}
          </p>
        ) : null}
      </div>
    </Dialog>
  );
}
