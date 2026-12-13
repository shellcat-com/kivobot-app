import { type Bot, GROUP_LIMITS, type Group } from "@kivobot/contracts";
import { BotAvatar, Button, cn, Dialog, Input, Select } from "@kivobot/ui";
import { Check } from "lucide-react";
import { useId, useRef, useState } from "react";
import { t } from "../../copy/en";
import { useBots, useConnectionStatus } from "../../hooks";
import { shell } from "../shell/store";
import { GroupAvatar } from "./GroupAvatar";
import { groupActions, useGroup } from "./hooks";
import { closeGroupDialog, useGroupUi } from "./store";

/** New group and Edit group, as the open dialog says. */
export function GroupDialogs() {
  const dialog = useGroupUi((s) => s.dialog);
  const group = useGroup(dialog && dialog.kind !== "create" ? dialog.groupId : null);
  if (dialog?.kind === "create") return <GroupForm key="create" group={null} />;
  if (dialog?.kind === "edit" && group) return <GroupForm key={group.id} group={group} />;
  return null;
}

/** The form: a name, 2 to 8 bots, and the lead. */
export function GroupForm(props: { group: Group | null }) {
  const { group } = props;
  const { bots, byId } = useBots();
  const { connection } = useConnectionStatus();
  const nameId = useId();
  const leadId = useId();
  const [name, setName] = useState(group?.name ?? "");
  /** A new group's chat opens behind the dialog; its message box gets focus on close. */
  const created = useRef(false);
  const [members, setMembers] = useState<string[]>(group?.memberIds ?? []);
  const [lead, setLead] = useState<string | null>(group?.leadId ?? null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const chosen = members.map((id) => byId[id]).filter((b): b is Bot => b !== undefined);
  const leadNow = lead !== null && members.includes(lead) ? lead : (members[0] ?? null);
  const tooFew = chosen.length < GROUP_LIMITS.minMembers;
  const full = chosen.length >= GROUP_LIMITS.maxMembers;
  const valid = name.trim().length > 0 && !tooFew;

  const toggle = (id: string) =>
    setMembers((list) =>
      list.includes(id) ? list.filter((m) => m !== id) : full ? list : [...list, id],
    );

  async function save() {
    if (!valid || leadNow === null) return;
    setBusy(true);
    setError(null);
    try {
      if (group) {
        await groupActions.update({
          id: group.id,
          name: name.trim(),
          memberIds: members,
          leadId: leadNow,
        });
      } else {
        const made = await groupActions.create({
          name: name.trim(),
          memberIds: members,
          leadId: leadNow,
        });
        shell().openGroup(made.id);
        created.current = true;
      }
      closeGroupDialog();
    } catch (e) {
      setError(t("groups.dialog.couldNot", { reason: e instanceof Error ? e.message : String(e) }));
    } finally {
      setBusy(false);
    }
  }

  return (
    <Dialog
      open
      finalFocus={() =>
        created.current
          ? document.querySelector<HTMLElement>('[data-testid="group-composer-input"]')
          : null
      }
      onOpenChange={(open) => {
        if (!open) closeGroupDialog();
      }}
      title={
        group ? t("groups.dialog.editTitle", { name: group.name }) : t("groups.dialog.createTitle")
      }
      description={t("groups.dialog.description")}
      closeLabel={t("groups.dialog.close")}
      footer={
        <>
          <Button variant="secondary" onClick={closeGroupDialog}>
            {t("groups.dialog.cancel")}
          </Button>
          <Button
            variant="primary"
            busy={busy}
            disabled={!valid || connection !== "open"}
            disabledReason={
              connection !== "open"
                ? t("shell.needsDaemon")
                : tooFew
                  ? t("groups.dialog.tooFew")
                  : t("groups.dialog.name")
            }
            onClick={() => void save()}
            data-testid="group-save"
          >
            {group ? t("groups.dialog.save") : t("groups.dialog.create")}
          </Button>
        </>
      }
    >
      <form
        className="flex flex-col gap-4"
        onSubmit={(e) => {
          e.preventDefault();
          void save();
        }}
      >
        <div className="flex items-center gap-3">
          <GroupAvatar colors={chosen.map((b) => b.avatar.color)} size={48} />
          <div className="flex min-w-0 flex-1 flex-col gap-1">
            <label htmlFor={nameId} className="text-caption font-medium text-muted">
              {t("groups.dialog.name")}
            </label>
            <Input
              id={nameId}
              value={name}
              maxLength={GROUP_LIMITS.name}
              placeholder={t("groups.dialog.namePlaceholder")}
              onChange={(e) => setName(e.target.value)}
              data-testid="group-name"
              autoFocus
            />
          </div>
        </div>
        <fieldset className="flex flex-col gap-1">
          <legend className="flex w-full items-baseline justify-between pb-1 text-caption font-medium text-muted">
            <span>{t("groups.dialog.members")}</span>
            <span className="tabular-nums">
              {chosen.length} / {GROUP_LIMITS.maxMembers}
            </span>
          </legend>
          {bots.length < GROUP_LIMITS.minMembers ? (
            <p className="text-small text-muted">{t("groups.dialog.noBots")}</p>
          ) : (
            <ul className="flex max-h-64 flex-col gap-0.5 overflow-y-auto rounded-card bg-surface-2 p-1">
              {bots.map((bot) => {
                const on = members.includes(bot.id);
                const blocked = !on && full;
                return (
                  <li key={bot.id}>
                    <label
                      title={blocked ? t("groups.dialog.tooMany") : undefined}
                      data-testid="group-member-option"
                      data-bot-id={bot.id}
                      className={cn(
                        "flex min-h-10 w-full min-w-0 cursor-pointer items-center gap-2 rounded-control px-2 text-left [--avatar-ring:var(--surface-2)] hover:bg-surface-3 has-focus-visible:outline-2 has-focus-visible:-outline-offset-2 has-focus-visible:outline-accent",
                        blocked && "cursor-not-allowed opacity-50",
                      )}
                    >
                      <input
                        type="checkbox"
                        className="peer sr-only"
                        checked={on}
                        disabled={blocked}
                        onChange={() => toggle(bot.id)}
                      />
                      <span
                        aria-hidden="true"
                        className={cn(
                          "inline-flex size-4 shrink-0 items-center justify-center rounded-[4px] border",
                          on ? "border-accent bg-accent text-ink-on-fill" : "border-border-control",
                        )}
                      >
                        {on ? <Check className="size-3" strokeWidth={2} /> : null}
                      </span>
                      <BotAvatar
                        shape={bot.avatar.shape}
                        color={bot.avatar.color}
                        size={24}
                        animate={false}
                      />
                      <span className="min-w-0 flex-1 truncate text-body">{bot.name}</span>
                      {bot.job ? (
                        <span className="max-w-1/2 truncate text-small text-muted">{bot.job}</span>
                      ) : null}
                    </label>
                  </li>
                );
              })}
            </ul>
          )}
          <p className="text-small text-muted">
            {full ? t("groups.dialog.tooMany") : t("groups.dialog.membersHint")}
          </p>
        </fieldset>
        {chosen.length > 0 ? (
          <div className="flex flex-col gap-1">
            <label htmlFor={leadId} className="text-caption font-medium text-muted">
              {t("groups.dialog.lead")}
            </label>
            <Select
              id={leadId}
              value={leadNow ?? undefined}
              onValueChange={setLead}
              options={chosen.map((b) => ({ value: b.id, label: b.name }))}
            />
            <p className="text-small text-muted">{t("groups.dialog.leadHint")}</p>
          </div>
        ) : null}
        {error ? (
          <p role="alert" className="text-small text-danger">
            {error}
          </p>
        ) : null}
        {/* Enter in the name field saves. */}
        <button type="submit" hidden aria-hidden="true" tabIndex={-1} />
      </form>
    </Dialog>
  );
}
