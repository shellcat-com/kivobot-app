import { HANDOFF_INCLUDES, type HandoffInclude, LIMITS } from "@kivobot/contracts";
import { Button, Dialog, Select, Textarea } from "@kivobot/ui";
import { useId, useState } from "react";
import { call } from "../../client/rpc";
import { t } from "../../copy/en";
import { useBots, useConnectionStatus } from "../../hooks";
import { shell } from "../shell/store";
import { groupActions, useGroup } from "./hooks";
import { closeGroupDialog, useGroupUi } from "./store";

/** Delete group and Hand off from a group, as the open dialog says. */
export function GroupActionDialogs() {
  const dialog = useGroupUi((s) => s.dialog);
  const group = useGroup(dialog && dialog.kind !== "create" ? dialog.groupId : null);
  if (!group) return null;
  if (dialog?.kind === "delete") return <DeleteGroup key={group.id} groupId={group.id} />;
  if (dialog?.kind === "handoff") return <HandOffGroup key={group.id} groupId={group.id} />;
  return null;
}

function DeleteGroup(props: { groupId: string }) {
  const group = useGroup(props.groupId);
  const { connection } = useConnectionStatus();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  if (!group) return null;
  async function confirm() {
    setBusy(true);
    setError(null);
    try {
      await groupActions.remove(props.groupId);
      closeGroupDialog();
    } catch (e) {
      setError(t("groups.delete.failed", { reason: e instanceof Error ? e.message : String(e) }));
    } finally {
      setBusy(false);
    }
  }
  return (
    <Dialog
      open
      onOpenChange={(open) => {
        if (!open) closeGroupDialog();
      }}
      title={t("groups.delete.title", { name: group.name })}
      closeLabel={t("groups.dialog.close")}
      footer={
        <>
          <Button variant="secondary" onClick={closeGroupDialog}>
            {t("groups.delete.cancel")}
          </Button>
          <Button
            variant="danger"
            busy={busy}
            disabled={connection !== "open"}
            disabledReason={t("shell.needsDaemon")}
            onClick={() => void confirm()}
            data-testid="delete-group-confirm"
          >
            {t("groups.delete.submit")}
          </Button>
        </>
      }
    >
      <p className="text-body">{t("groups.delete.body")}</p>
      {error ? (
        <p role="alert" className="pt-3 text-small text-danger">
          {error}
        </p>
      ) : null}
    </Dialog>
  );
}

function HandOffGroup(props: { groupId: string }) {
  const group = useGroup(props.groupId);
  const { bots } = useBots();
  const { connection } = useConnectionStatus();
  const toId = useId();
  const includeId = useId();
  const noteId = useId();
  const [to, setTo] = useState<string | null>(null);
  const [include, setInclude] = useState<HandoffInclude>("last_task");
  const [note, setNote] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  if (!group) return null;
  const from = group.leadId ?? group.memberIds[0] ?? null;
  const target = bots.find((b) => b.id === to) ?? null;
  async function submit() {
    if (!target || from === null) return;
    setBusy(true);
    setError(null);
    try {
      await call("chat.handOff", {
        fromBotId: from,
        fromGroupId: props.groupId,
        toBotId: target.id,
        include,
        ...(note.trim() ? { note: note.trim() } : {}),
      });
      closeGroupDialog();
      shell().notify(t("groups.handoff.done", { name: target.name }));
    } catch (e) {
      setError(
        t("groups.handoff.couldNot", { reason: e instanceof Error ? e.message : String(e) }),
      );
    } finally {
      setBusy(false);
    }
  }
  return (
    <Dialog
      open
      onOpenChange={(open) => {
        if (!open) closeGroupDialog();
      }}
      title={t("groups.handoff.title", { name: group.name })}
      description={t("groups.handoff.description")}
      closeLabel={t("groups.dialog.close")}
      footer={
        <>
          <Button variant="secondary" onClick={closeGroupDialog}>
            {t("groups.handoff.cancel")}
          </Button>
          <Button
            variant="primary"
            busy={busy}
            disabled={!target || connection !== "open"}
            disabledReason={connection !== "open" ? t("shell.needsDaemon") : t("groups.handoff.to")}
            onClick={() => void submit()}
            data-testid="group-handoff-submit"
          >
            {t("groups.handoff.submit")}
          </Button>
        </>
      }
    >
      <div className="flex flex-col gap-4">
        <div className="flex flex-col gap-1">
          <label htmlFor={toId} className="text-caption font-medium text-muted">
            {t("groups.handoff.to")}
          </label>
          <Select
            id={toId}
            value={to ?? undefined}
            placeholder={t("groups.handoff.to")}
            onValueChange={setTo}
            options={bots.map((b) => ({ value: b.id, label: b.name }))}
          />
        </div>
        <div className="flex flex-col gap-1">
          <label htmlFor={includeId} className="text-caption font-medium text-muted">
            {t("groups.handoff.include")}
          </label>
          <Select
            id={includeId}
            value={include}
            onValueChange={(v) => setInclude(v as HandoffInclude)}
            options={HANDOFF_INCLUDES.map((value) => ({
              value,
              label: t(`handoff.dialog.includeOptions.${value}`),
            }))}
          />
        </div>
        <div className="flex flex-col gap-1">
          <label htmlFor={noteId} className="text-caption font-medium text-muted">
            {t("groups.handoff.note")}
          </label>
          <Textarea
            id={noteId}
            value={note}
            maxLength={LIMITS.note}
            placeholder={t("groups.handoff.notePlaceholder")}
            onChange={(e) => setNote(e.target.value)}
          />
        </div>
        {error ? (
          <p role="alert" className="text-small text-danger">
            {error}
          </p>
        ) : null}
      </div>
    </Dialog>
  );
}
