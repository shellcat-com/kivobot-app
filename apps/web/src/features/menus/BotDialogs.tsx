import { type Avatar, type Bot, LIMITS } from "@kivobot/contracts";
import { Button, Dialog, Input } from "@kivobot/ui";
import { type FormEvent, useId, useState } from "react";
import { call } from "../../client/rpc";
import { t } from "../../copy/en";
import { useBot, useConnectionStatus } from "../../hooks";
import { AvatarPicker } from "../bots/AvatarPicker";
import { useWidthClass } from "../shell/layout";
import { SHEET_CLASS } from "./sheet";
import { useMenusUi } from "./ui";

// "Rename…" and "Change avatar…" from the bot menu. Each is one small dialog with one job.

function reason(e: unknown): string {
  return e instanceof Error ? e.message : String(e);
}

export function RenameDialog() {
  const botId = useMenusUi((s) => s.renameBotId);
  const close = useMenusUi((s) => s.closeDialogs);
  const bot = useBot(botId);
  if (!bot) return null;
  return <RenameForm key={bot.id} bot={bot} onClose={close} />;
}

function RenameForm({ bot, onClose }: { bot: Bot; onClose: () => void }) {
  const [name, setName] = useState(bot.name);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const { connection } = useConnectionStatus();
  const narrow = useWidthClass() === "narrow";
  const fieldId = useId();
  const errorId = useId();
  const trimmed = name.trim();

  const submit = async (event?: FormEvent) => {
    event?.preventDefault();
    if (trimmed.length === 0) {
      setError(t("menus.rename.empty"));
      return;
    }
    if (trimmed === bot.name) {
      onClose();
      return;
    }
    setBusy(true);
    setError(null);
    try {
      await call("bots.update", { id: bot.id, name: trimmed });
      onClose();
    } catch (e) {
      setError(t("menus.rename.couldNotSave", { reason: reason(e) }));
    } finally {
      setBusy(false);
    }
  };

  return (
    <Dialog
      open
      onOpenChange={(open) => {
        if (!open) onClose();
      }}
      title={t("menus.rename.title", { name: bot.name })}
      closeLabel={t("menus.close")}
      className={narrow ? SHEET_CLASS : undefined}
      footer={
        <Button
          variant="primary"
          busy={busy}
          disabled={connection !== "open"}
          onClick={() => void submit()}
          data-testid="rename-save"
        >
          {t("menus.rename.save")}
        </Button>
      }
    >
      <form onSubmit={(e) => void submit(e)} className="flex flex-col gap-2">
        <label htmlFor={fieldId} className="text-caption font-medium text-muted">
          {t("menus.rename.field")}
        </label>
        <Input
          id={fieldId}
          data-testid="rename-field"
          value={name}
          maxLength={LIMITS.botName}
          invalid={error !== null}
          aria-describedby={error ? errorId : undefined}
          onChange={(e) => setName(e.target.value)}
          onFocus={(e) => e.currentTarget.select()}
          // The dialog's one job is this field, so it starts there with the name selected.
          autoFocus
        />
        {error ? (
          <p id={errorId} role="alert" className="text-small text-danger">
            {error}
          </p>
        ) : null}
      </form>
    </Dialog>
  );
}

export function AvatarDialog() {
  const botId = useMenusUi((s) => s.avatarBotId);
  const close = useMenusUi((s) => s.closeDialogs);
  const bot = useBot(botId);
  if (!bot) return null;
  return <AvatarForm key={bot.id} bot={bot} onClose={close} />;
}

function AvatarForm({ bot, onClose }: { bot: Bot; onClose: () => void }) {
  const [avatar, setAvatar] = useState<Avatar>(bot.avatar);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const { connection } = useConnectionStatus();
  const narrow = useWidthClass() === "narrow";

  const save = async () => {
    if (avatar.shape === bot.avatar.shape && avatar.color === bot.avatar.color) {
      onClose();
      return;
    }
    setBusy(true);
    setError(null);
    try {
      await call("bots.update", { id: bot.id, avatar });
      onClose();
    } catch (e) {
      setError(t("menus.avatar.couldNotSave", { reason: reason(e) }));
    } finally {
      setBusy(false);
    }
  };

  return (
    <Dialog
      open
      onOpenChange={(open) => {
        if (!open) onClose();
      }}
      title={t("menus.avatar.title", { name: bot.name })}
      closeLabel={t("menus.close")}
      className={narrow ? SHEET_CLASS : undefined}
      footer={
        <Button
          variant="primary"
          busy={busy}
          disabled={connection !== "open"}
          onClick={() => void save()}
          data-testid="avatar-save"
        >
          {t("menus.avatar.save")}
        </Button>
      }
    >
      <AvatarPicker value={avatar} onChange={setAvatar} />
      {error ? (
        <p role="alert" className="text-small text-danger">
          {error}
        </p>
      ) : null}
    </Dialog>
  );
}
