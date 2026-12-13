import type { Bot, Connection } from "@kivobot/contracts";
import { Button, Dialog, Select, StatusDot } from "@kivobot/ui";
import { Brain, MessageSquareOff } from "lucide-react";
import { useState } from "react";
import { t } from "../../../copy/en";
import { isReady, useBots, useConnections } from "../../../hooks";
import { providerName, statusLine, statusTone } from "../../connections/status";
import { shell } from "../../shell/store";
import { reasonOf } from "../logic/words";
import { InlineError } from "../parts";

const BUSY = ["thinking", "working", "waiting_approval", "waiting_user"];

/** The providers a bot can move to: ready, and not the one it is on. */
export function switchTargets(bot: Bot, connections: Connection[]): Connection[] {
  return connections.filter((c) => c.id !== bot.connectionId && isReady(c));
}

/**
 * "Runs on" with the change flow of J8: pick another ready provider, read the warning that
 * the conversation does not carry over (memory does), then confirm. The core adds an
 * `engine_changed` note to the chat.
 */
export function RunsOn(props: { bot: Bot; disabled: boolean; selectId?: string }) {
  const { bot } = props;
  const { connections, byId } = useConnections();
  const { setConnection } = useBots();
  const [target, setTarget] = useState<Connection | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const current = byId[bot.connectionId] ?? null;
  const targets = switchTargets(bot, connections);
  const working = BUSY.includes(bot.status.state);

  const confirm = async () => {
    if (!target) return;
    setBusy(true);
    setError(null);
    try {
      await setConnection(bot.id, target.id);
      setTarget(null);
    } catch (e) {
      setError(reasonOf(e));
      setTarget(null);
    } finally {
      setBusy(false);
    }
  };

  const targetName = target ? providerName(target) : "";
  return (
    <div className="flex flex-col gap-2" data-testid="runs-on">
      <div className="flex min-w-0 flex-col rounded-card bg-surface-2 px-3 py-2">
        <span className="truncate text-body font-medium" data-testid="runs-on-name">
          {current ? providerName(current) : t("panels.details.noProvider")}
        </span>
        {current ? (
          <StatusDot
            tone={statusTone(current)}
            label={statusLine(current, { short: true })}
            className="min-w-0 [&>span:last-child]:truncate"
          />
        ) : null}
      </div>
      {targets.length > 0 ? (
        <Select
          id={props.selectId}
          aria-label={t("panels.details.pickProvider")}
          placeholder={t("panels.details.pickProvider")}
          value=""
          disabled={props.disabled || working || busy}
          options={targets.map((c) => ({ value: c.id, label: providerName(c) }))}
          onValueChange={(id) => {
            setError(null);
            setTarget(byId[id] ?? null);
          }}
          className="w-full"
        />
      ) : (
        <div className="flex flex-col items-start gap-1">
          <p className="text-small text-muted">{t("panels.details.noOtherProvider")}</p>
          <Button variant="text" onClick={() => shell().openSettings("providers")}>
            {t("panels.details.openProviders")}
          </Button>
        </div>
      )}
      {working && targets.length > 0 ? (
        <p className="text-small text-muted">{t("panels.details.switchBusy")}</p>
      ) : null}
      {error ? <InlineError text={t("panels.couldNotSave", { reason: error })} /> : null}
      <Dialog
        open={target !== null}
        onOpenChange={(open) => {
          if (!open && !busy) setTarget(null);
        }}
        title={t("panels.details.switchTitle", { name: bot.name, provider: targetName })}
        closeLabel={t("panels.cancel")}
        footer={
          <>
            <Button variant="secondary" onClick={() => setTarget(null)} disabled={busy}>
              {t("panels.cancel")}
            </Button>
            <Button
              variant="primary"
              busy={busy}
              onClick={() => void confirm()}
              data-testid="runs-on-confirm"
            >
              {t("panels.details.switchConfirm", { provider: targetName })}
            </Button>
          </>
        }
      >
        <div className="flex flex-col gap-3 text-body" data-testid="runs-on-warning">
          <p className="flex gap-3">
            <MessageSquareOff
              className="mt-0.5 size-4 shrink-0 text-warning"
              strokeWidth={1.5}
              aria-hidden="true"
            />
            <span>{t("panels.details.switchBody", { name: bot.name, provider: targetName })}</span>
          </p>
          <p className="flex gap-3 text-small text-muted">
            <Brain className="mt-0.5 size-4 shrink-0" strokeWidth={1.5} aria-hidden="true" />
            <span>{t("panels.details.switchModel", { provider: targetName })}</span>
          </p>
        </div>
      </Dialog>
    </div>
  );
}
