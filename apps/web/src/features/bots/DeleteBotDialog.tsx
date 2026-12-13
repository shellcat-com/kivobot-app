import type { Bot } from "@kivobot/contracts";
import { Button, Dialog } from "@kivobot/ui";
import { FolderCheck, Trash2 } from "lucide-react";
import { useState } from "react";
import { t } from "../../copy/en";
import { useBot, useBots, useConnectionStatus } from "../../hooks";
import { useShell } from "../shell/store";

/**
 * Delete a bot (J17). Says what goes (the chat, memory, routines, saved rules) and what
 * stays (the files in its folder). Opened through `shell().openDeleteBot(id)`.
 */
export function DeleteBotDialog() {
  const botId = useShell((s) => s.deleteBotId);
  const close = useShell((s) => s.closeDeleteBot);
  const bot = useBot(botId);
  if (!bot) return null;
  return <DeleteBotConfirm key={bot.id} bot={bot} onClose={close} />;
}

export function DeleteBotConfirm(props: { bot: Bot; onClose: () => void }) {
  const { bot } = props;
  const { remove } = useBots();
  const { connection } = useConnectionStatus();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const online = connection === "open";

  async function confirm() {
    setBusy(true);
    setError(null);
    try {
      await remove(bot.id);
      props.onClose();
    } catch (e) {
      setError(t("bots.delete.failed", { reason: e instanceof Error ? e.message : String(e) }));
    } finally {
      setBusy(false);
    }
  }

  return (
    <Dialog
      open
      onOpenChange={(next) => {
        if (!next) props.onClose();
      }}
      title={t("bots.delete.title", { name: bot.name })}
      closeLabel={t("bots.close")}
      footer={
        <>
          <Button variant="secondary" onClick={props.onClose}>
            {t("bots.cancel")}
          </Button>
          <Button
            variant="danger"
            busy={busy}
            disabled={!online}
            disabledReason={t("bots.create.offline")}
            onClick={() => void confirm()}
            data-testid="delete-bot-confirm"
          >
            {t("bots.delete.submit")}
          </Button>
        </>
      }
    >
      <div className="flex flex-col gap-4 text-body">
        <div className="flex gap-3">
          <Trash2
            className="mt-0.5 size-4 shrink-0 text-danger"
            strokeWidth={1.5}
            aria-hidden="true"
          />
          <div className="flex flex-col gap-1">
            <p className="font-medium">{t("bots.delete.goesTitle")}</p>
            <p className="text-small text-muted">{t("bots.delete.goesBody", { name: bot.name })}</p>
          </div>
        </div>
        <div className="flex gap-3">
          <FolderCheck
            className="mt-0.5 size-4 shrink-0 text-success"
            strokeWidth={1.5}
            aria-hidden="true"
          />
          <div className="flex min-w-0 flex-col gap-1">
            <p className="font-medium">{t("bots.delete.staysTitle")}</p>
            <p className="text-small text-muted">{t("bots.delete.staysBody")}</p>
            <code className="truncate rounded-control bg-surface-2 px-2 py-1 font-code text-code text-muted">
              {bot.workspacePath}
            </code>
          </div>
        </div>
        {bot.isPrimary ? (
          <p className="text-small text-warning">{t("bots.delete.primaryNote")}</p>
        ) : null}
        {error ? (
          <p role="alert" className="text-small text-danger">
            {error}
          </p>
        ) : null}
      </div>
    </Dialog>
  );
}
