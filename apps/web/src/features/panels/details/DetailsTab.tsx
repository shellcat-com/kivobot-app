import { type Avatar, type Bot, LIMITS, type Run } from "@kivobot/contracts";
import { BotAvatar, Button, Dialog, Skeleton, Switch } from "@kivobot/ui";
import { Pencil, RotateCcw, Trash2 } from "lucide-react";
import { useEffect, useId, useState } from "react";
import { t } from "../../../copy/en";
import { useBots, useConnections, useRun, useSettings } from "../../../hooks";
import { AvatarPicker } from "../../bots/AvatarPicker";
import { shell, useShell } from "../../shell/store";
import { useLatestRunId, useOnline, useRules } from "../data/hooks";
import { compactNumber, reasonOf } from "../logic/words";
import { InlineError, ReadOnlyNote, SaveLine, Section, TextField, useSave } from "../parts";
import { DETAILS_SLOTS, type DetailsSlotName, draftKey, useDetailsSlot } from "../store";
import { ModelEffort } from "./ModelEffort";
import { PermissionModePicker } from "./PermissionModePicker";
import { FreeModelNote, ReplyStylePicker } from "./ReplyStyle";
import { RulesList } from "./RulesList";
import { RunsOn } from "./RunsOn";

const BUSY = ["thinking", "working", "waiting_approval", "waiting_user"];

export function checkName(name: string): string | null {
  const trimmed = name.trim();
  if (!trimmed) return t("panels.details.nameEmpty");
  if (trimmed.length > LIMITS.botName)
    return t("panels.details.nameTooLong", { n: LIMITS.botName });
  return null;
}

export function checkFolder(path: string): string | null {
  const trimmed = path.trim();
  if (!trimmed) return t("panels.details.folderEmpty");
  if (!/^(\/|~\/|[A-Za-z]:[\\/])/.test(trimmed)) return t("panels.details.folderAbsolute");
  return null;
}

export function checkLength(max: number) {
  return (value: string) => (value.length > max ? t("panels.details.tooLong", { max }) : null);
}

/**
 * The Details tab (master plan 8.2 and 5.2): who the bot is, how it works, where it works,
 * what it may do, and the two big actions. Each control saves on its own and says so.
 * While the daemon is unreachable everything is read only.
 */
export function DetailsTab(props: { bot: Bot }) {
  const { bot } = props;
  const { settings } = useSettings();
  const { update } = useBots();
  const connections = useConnections();
  const online = useOnline();
  const readOnly = !online;
  const runsOnId = useId();
  const section = useShell((s) => s.panelSection);

  // "Switch provider" in the chat opens the panel here.
  useEffect(() => {
    if (section !== "runsOn") return;
    const target = document.getElementById(`${runsOnId}-section`);
    target?.scrollIntoView({ block: "start" });
    (document.getElementById(runsOnId) ?? target)?.focus({ preventScroll: true });
    useShell.setState({ panelSection: null });
  }, [section, runsOnId]);

  if (!settings) return <DetailsSkeleton />;

  const save = (patch: Omit<Parameters<typeof update>[0], "id">) =>
    update({ id: bot.id, ...patch });

  return (
    <div className="flex flex-col gap-6" data-testid="details-tab">
      {readOnly ? <ReadOnlyNote /> : null}

      <Identity bot={bot} disabled={readOnly} onSave={save} />

      <TextField
        label={t("panels.details.job")}
        value={bot.job ?? ""}
        placeholder={t("panels.details.jobPlaceholder")}
        check={checkLength(LIMITS.job)}
        disabled={readOnly}
        onSave={(job) => save({ job: job.trim() ? job : null })}
        draftKey={draftKey(bot.id, "job")}
        testId="details-job"
      />

      <TextField
        label={t("panels.details.instructions")}
        value={bot.instructions ?? ""}
        multiline
        rows={6}
        max={LIMITS.instructions}
        check={checkLength(LIMITS.instructions)}
        placeholder={t("panels.details.instructionsPlaceholder", { name: bot.name })}
        help={t("panels.details.instructionsHelp", { name: bot.name })}
        disabled={readOnly}
        onSave={(instructions) => save({ instructions: instructions.trim() ? instructions : null })}
        draftKey={draftKey(bot.id, "instructions")}
        testId="details-instructions"
      />

      <SwitchRow
        label={t("panels.details.canAskTeam")}
        help={t("panels.details.canAskTeamHelp", { name: bot.name })}
        checked={bot.canAskTeam}
        disabled={readOnly}
        onChange={(canAskTeam) => save({ canAskTeam })}
        testId="details-can-ask"
      />

      <Section
        title={t("panels.details.runsOn")}
        id={`${runsOnId}-section`}
        testId="section-runs-on"
      >
        <RunsOn bot={bot} disabled={readOnly} selectId={runsOnId} />
        <ModelEffort key={bot.connectionId} bot={bot} disabled={readOnly} />
        <FreeModelNote billing={connections.byId[bot.connectionId]?.billing ?? null} />
      </Section>

      <Section title={t("botTools.replyStyle.label")}>
        <ReplyStylePicker
          value={bot.replyStyle ?? "normal"}
          disabled={readOnly}
          onChange={(replyStyle) => save({ replyStyle })}
        />
      </Section>

      <Section title={t("panels.details.mode")}>
        <PermissionModePicker
          botName={bot.name}
          value={bot.permissionMode}
          fullAutoAllowed={settings.fullAutoAllowed}
          disabled={readOnly}
          onChange={(permissionMode) => save({ permissionMode })}
        />
      </Section>

      <Section
        title={t("panels.details.workspace")}
        help={t("panels.details.workspaceHelp", { name: bot.name })}
      >
        <TextField
          label={t("panels.details.folderLabel")}
          value={bot.workspacePath}
          code
          check={checkFolder}
          disabled={readOnly}
          onSave={(workspacePath) => save({ workspacePath: workspacePath.trim() })}
          draftKey={draftKey(bot.id, "folder")}
          testId="details-folder"
        />
        <SwitchRow
          label={t("panels.details.projectInstructions")}
          help={t("panels.details.projectInstructionsHelp")}
          checked={bot.loadProjectInstructions}
          disabled={readOnly}
          onChange={(loadProjectInstructions) => save({ loadProjectInstructions })}
          testId="details-project-instructions"
        />
      </Section>

      {DETAILS_SLOTS.map((name) => (
        <DetailsSlot key={name} name={name} bot={bot} readOnly={readOnly} />
      ))}

      <RulesSection bot={bot} disabled={readOnly} />

      <UsageSection bot={bot} />

      <Section title={t("panels.details.dangerZone")}>
        <ResetConversation bot={bot} disabled={readOnly} />
        <div className="flex flex-col items-start gap-1">
          <Button
            variant="secondary"
            icon={<Trash2 className="size-4 text-danger" strokeWidth={1.5} aria-hidden="true" />}
            disabled={readOnly}
            disabledReason={t("panels.offlineShort")}
            onClick={() => shell().openDeleteBot(bot.id)}
            data-testid="details-delete"
          >
            {t("panels.details.deleteBot")}
          </Button>
          <p className="text-small text-muted">{t("panels.details.deleteHelp")}</p>
        </div>
      </Section>
    </div>
  );
}

export function DetailsSkeleton() {
  return (
    <div className="flex flex-col gap-6" data-testid="details-loading" aria-busy="true">
      <span className="sr-only" role="status">
        {t("panels.loading")}
      </span>
      <div className="flex items-center gap-3">
        <Skeleton className="size-(--avatar-lg) rounded-full" />
        <Skeleton className="h-(--control-height) flex-1 rounded-control" />
      </div>
      <Skeleton className="h-(--control-height) rounded-control" />
      <Skeleton className="h-28 rounded-control" />
      <Skeleton className="h-16 rounded-card" />
      <Skeleton className="h-40 rounded-card" />
    </div>
  );
}

function Identity(props: {
  bot: Bot;
  disabled: boolean;
  onSave: (patch: { name?: string; avatar?: Avatar }) => Promise<unknown>;
}) {
  const { bot } = props;
  const { settings } = useSettings();
  const [open, setOpen] = useState(false);
  return (
    <div className="flex items-start gap-3 [--avatar-ring:var(--surface-1)]">
      <div className="flex flex-col items-center gap-1">
        <BotAvatar
          shape={bot.avatar.shape}
          color={bot.avatar.color}
          state={bot.status.state}
          size={64}
          isPrimary={bot.isPrimary}
          animate={settings?.animateAvatars ?? true}
          label={bot.name}
        />
        <Button
          variant="text"
          icon={<Pencil className="size-3.5" strokeWidth={1.5} aria-hidden="true" />}
          disabled={props.disabled}
          disabledReason={t("panels.offlineShort")}
          onClick={() => setOpen(true)}
          data-testid="details-change-avatar"
        >
          {t("panels.details.avatar")}
        </Button>
      </div>
      <div className="min-w-0 flex-1">
        <TextField
          label={t("panels.details.name")}
          value={bot.name}
          check={checkName}
          disabled={props.disabled}
          onSave={(name) => props.onSave({ name: name.trim() })}
          draftKey={draftKey(bot.id, "name")}
          testId="details-name"
        />
      </div>
      {open ? (
        <AvatarDialog
          bot={bot}
          onClose={() => setOpen(false)}
          onSave={(avatar) => props.onSave({ avatar })}
        />
      ) : null}
    </div>
  );
}

function AvatarDialog(props: {
  bot: Bot;
  onClose: () => void;
  onSave: (avatar: Avatar) => Promise<unknown>;
}) {
  const [avatar, setAvatar] = useState<Avatar>(props.bot.avatar);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const changed =
    avatar.shape !== props.bot.avatar.shape || avatar.color !== props.bot.avatar.color;
  const confirm = async () => {
    setBusy(true);
    setError(null);
    try {
      await props.onSave(avatar);
      props.onClose();
    } catch (e) {
      setError(t("panels.couldNotSave", { reason: reasonOf(e) }));
    } finally {
      setBusy(false);
    }
  };
  return (
    <Dialog
      open
      onOpenChange={(open) => {
        if (!open) props.onClose();
      }}
      title={t("panels.details.avatarTitle", { name: props.bot.name })}
      closeLabel={t("panels.cancel")}
      footer={
        <>
          <Button variant="secondary" onClick={props.onClose}>
            {t("panels.cancel")}
          </Button>
          <Button
            variant="primary"
            busy={busy}
            disabled={!changed}
            onClick={() => void confirm()}
            data-testid="avatar-save"
          >
            {t("panels.details.saveAvatar")}
          </Button>
        </>
      }
    >
      <div className="flex flex-col items-center gap-4">
        <BotAvatar shape={avatar.shape} color={avatar.color} state="idle" size={96} />
        <AvatarPicker value={avatar} onChange={setAvatar} />
        {error ? (
          <p role="alert" className="text-small text-danger">
            {error}
          </p>
        ) : null}
      </div>
    </Dialog>
  );
}

function SwitchRow(props: {
  label: string;
  help: string;
  checked: boolean;
  disabled: boolean;
  onChange: (value: boolean) => Promise<unknown>;
  testId?: string;
}) {
  const id = useId();
  const { save, run, retry } = useSave();
  return (
    <div className="flex flex-col gap-1" data-testid={props.testId}>
      <div className="flex items-start gap-3">
        <div className="flex min-w-0 flex-1 flex-col">
          <label htmlFor={id} className="text-body font-medium">
            {props.label}
          </label>
          <p id={`${id}-help`} className="text-small text-muted">
            {props.help}
          </p>
        </div>
        <Switch
          id={id}
          checked={props.checked}
          disabled={props.disabled || save.state === "saving"}
          onCheckedChange={(value) => void run(() => props.onChange(value))}
        />
      </div>
      <SaveLine save={save} onRetry={retry} />
    </div>
  );
}

function DetailsSlot(props: { name: DetailsSlotName; bot: Bot; readOnly: boolean }) {
  const Slot = useDetailsSlot(props.name);
  if (!Slot) return null;
  return (
    <Section title={t(`panels.slots.${props.name}`)} testId={`details-slot-${props.name}`}>
      <Slot bot={props.bot} readOnly={props.readOnly} />
    </Section>
  );
}

function RulesSection(props: { bot: Bot; disabled: boolean }) {
  const rules = useRules(props.bot.id);
  return (
    <Section title={t("panels.details.rules")} help={t("panels.details.rulesHelp")}>
      <RulesList
        botName={props.bot.name}
        load={rules}
        disabled={props.disabled}
        onRemove={rules.remove}
      />
    </Section>
  );
}

function UsageSection(props: { bot: Bot }) {
  const { runId, loading } = useLatestRunId(props.bot.id);
  const { run } = useRun(runId);
  return (
    <Section title={t("panels.details.usage")}>
      <UsageView run={run} loading={loading || (runId !== null && run === null)} />
    </Section>
  );
}

export function UsageView(props: { run: Run | null; loading: boolean }) {
  if (props.loading) return <Skeleton className="h-12 rounded-card" />;
  if (!props.run) return <p className="text-small text-muted">{t("panels.details.usageNone")}</p>;
  const usage = props.run.usage;
  const cells: Array<[string, string]> = [];
  if (usage?.inputTokens !== undefined) {
    cells.push([
      t("panels.details.usageInput"),
      t("panels.details.tokens", { n: compactNumber(usage.inputTokens) }),
    ]);
  }
  if (usage?.outputTokens !== undefined) {
    cells.push([
      t("panels.details.usageOutput"),
      t("panels.details.tokens", { n: compactNumber(usage.outputTokens) }),
    ]);
  }
  if (usage?.costUsd !== undefined) {
    cells.push([
      t("panels.details.usageCost"),
      `$${usage.costUsd.toFixed(usage.costUsd < 1 ? 4 : 2)}`,
    ]);
  }
  if (cells.length === 0) {
    return <p className="text-small text-muted">{t("panels.details.usageNotReported")}</p>;
  }
  return (
    <dl className="grid grid-cols-3 gap-2" data-testid="usage">
      {cells.map(([label, value]) => (
        <div key={label} className="flex flex-col rounded-card bg-surface-2 px-3 py-2">
          <dt className="text-caption text-muted">{label}</dt>
          <dd className="text-body font-medium tabular-nums">{value}</dd>
        </div>
      ))}
    </dl>
  );
}

function ResetConversation(props: { bot: Bot; disabled: boolean }) {
  const { bot } = props;
  const { resetConversation } = useBots();
  const [open, setOpen] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const working = BUSY.includes(bot.status.state);
  const confirm = async () => {
    setBusy(true);
    setError(null);
    try {
      await resetConversation(bot.id);
      setOpen(false);
      shell().notify(t("panels.details.resetDone"));
    } catch (e) {
      setError(t("panels.couldNotSave", { reason: reasonOf(e) }));
    } finally {
      setBusy(false);
    }
  };
  return (
    <div className="flex flex-col items-start gap-1">
      <Button
        variant="secondary"
        icon={<RotateCcw className="size-4" strokeWidth={1.5} aria-hidden="true" />}
        disabled={props.disabled || working}
        disabledReason={working ? t("panels.details.resetBusy") : t("panels.offlineShort")}
        onClick={() => {
          setError(null);
          setOpen(true);
        }}
        data-testid="details-reset"
      >
        {t("panels.details.reset")}
      </Button>
      <p className="text-small text-muted">{t("panels.details.resetHelp", { name: bot.name })}</p>
      {error && !open ? <InlineError text={error} /> : null}
      <Dialog
        open={open}
        onOpenChange={(next) => {
          if (!next && !busy) setOpen(false);
        }}
        title={t("panels.details.resetTitle", { name: bot.name })}
        closeLabel={t("panels.cancel")}
        footer={
          <>
            <Button variant="secondary" onClick={() => setOpen(false)} disabled={busy}>
              {t("panels.cancel")}
            </Button>
            <Button
              variant="primary"
              busy={busy}
              onClick={() => void confirm()}
              data-testid="reset-confirm"
            >
              {t("panels.details.resetConfirm")}
            </Button>
          </>
        }
      >
        <p className="text-body">{t("panels.details.resetBody", { name: bot.name })}</p>
        {error ? (
          <p role="alert" className="text-small text-danger">
            {error}
          </p>
        ) : null}
      </Dialog>
    </div>
  );
}
