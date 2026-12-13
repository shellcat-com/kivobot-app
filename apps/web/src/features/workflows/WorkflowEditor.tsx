import {
  type Bot,
  type RoutineSchedule,
  WORKFLOW_LIMITS,
  type Workflow,
  type WorkflowStep,
} from "@kivobot/contracts";
import { BotAvatar, Button, Dialog, IconButton, Input, Select, Textarea } from "@kivobot/ui";
import { ArrowDown, ArrowUp, Bot as BotIcon, Eye, Trash2 } from "lucide-react";
import { useId, useMemo, useState } from "react";
import { create } from "zustand";
import { call } from "../../client/rpc";
import { t } from "../../copy/en";
import { useBots } from "../../hooks";
import { useAppStore } from "../../state/store";
import { dayName, fromSchedule, scheduleText, toSchedule } from "../panels/logic/schedule";
import { shell } from "../shell/store";
import { reloadWorkflows } from "./useWorkflows";

// The workflow editor (M2, T43): a name, the steps in order, and a schedule. A step is "a bot
// does <instruction>" or "you review". No branching. Up and down buttons move a step, so the
// order works with the keyboard. The schedule is a routine of the first step's bot.

export const useWorkflowEditor = create<{ open: boolean; workflow: Workflow | null }>()(() => ({
  open: false,
  workflow: null,
}));

export function openWorkflowEditor(workflow: Workflow | null = null): void {
  useWorkflowEditor.setState({ open: true, workflow });
}

interface StepDraft {
  key: string;
  id?: string;
  kind: WorkflowStep["kind"];
  botId: string;
  instruction: string;
}

type ScheduleKind = "off" | "daily" | "weekdays" | "weekly" | "keep";

interface ScheduleDraft {
  kind: ScheduleKind;
  time: string;
  day: number;
}

let keys = 0;
const nextKey = () => `s${++keys}`;

function draftsOf(workflow: Workflow | null): StepDraft[] {
  if (!workflow) return [{ key: nextKey(), kind: "bot", botId: "", instruction: "" }];
  return workflow.steps.map((s) => ({
    key: nextKey(),
    id: s.id,
    kind: s.kind,
    botId: s.kind === "bot" ? s.botId : "",
    instruction: s.instruction ?? "",
  }));
}

function scheduleDraftOf(schedule: RoutineSchedule | null): ScheduleDraft {
  const base: ScheduleDraft = { kind: "off", time: "09:00", day: 1 };
  if (!schedule) return base;
  const choice = fromSchedule(schedule);
  if (choice.kind === "daily" || choice.kind === "weekdays")
    return { ...base, kind: choice.kind, time: choice.time };
  if (choice.kind === "weekly") return { kind: "weekly", time: choice.time, day: choice.day };
  return { ...base, kind: "keep" };
}

/** The first problem with the steps, in words, or null. */
export function stepsProblem(steps: readonly StepDraft[]): string | null {
  for (const [i, step] of steps.entries()) {
    const number = i + 1;
    if (i === 0 && step.kind !== "bot") return t("workflows.editor.firstIsBot");
    if (step.kind === "review" && steps[i - 1]?.kind === "review")
      return t("workflows.editor.reviewAfterReview");
    if (step.kind === "bot" && step.botId === "") return t("workflows.editor.needBot", { number });
    if (step.kind === "bot" && step.instruction.trim() === "")
      return t("workflows.editor.needInstruction", { number });
  }
  return null;
}

export function WorkflowEditor() {
  const { open, workflow } = useWorkflowEditor();
  const close = () => useWorkflowEditor.setState({ open: false });
  return (
    <Dialog
      open={open}
      onOpenChange={(next) => (next ? null : close())}
      title={workflow ? t("workflows.editor.editTitle") : t("workflows.editor.newTitle")}
      description={t("workflows.editor.description")}
      className="w-[min(44rem,calc(100vw-2rem))]"
    >
      {open ? <EditorBody key={workflow?.id ?? "new"} workflow={workflow} onDone={close} /> : null}
    </Dialog>
  );
}

function StepRow(props: {
  step: StepDraft;
  index: number;
  count: number;
  bots: Bot[];
  onChange: (change: Partial<StepDraft>) => void;
  onMove: (by: -1 | 1) => void;
  onRemove: () => void;
}) {
  const { step, index, count, bots } = props;
  const number = index + 1;
  const instructionId = useId();
  const bot = bots.find((b) => b.id === step.botId);
  const missing = step.kind === "bot" && step.botId !== "" && !bot;
  return (
    <li
      className="flex flex-col gap-2 rounded-card bg-surface-2 p-3"
      data-testid={`workflow-step-${index}`}
    >
      <div className="flex flex-wrap items-center gap-2">
        <span className="min-w-14 text-caption font-medium text-muted tabular-nums">
          {t("workflows.editor.stepNumber", { number })}
        </span>
        <Select
          aria-label={t("workflows.editor.kindLabel", { number })}
          value={step.kind}
          onValueChange={(kind) => props.onChange({ kind: kind as StepDraft["kind"] })}
          options={[
            { value: "bot", label: t("workflows.editor.kindBot") },
            { value: "review", label: t("workflows.editor.kindReview"), disabled: index === 0 },
          ]}
          className="w-36"
        />
        {step.kind === "bot" ? (
          <Select
            aria-label={t("workflows.editor.botLabel", { number })}
            value={step.botId === "" || missing ? undefined : step.botId}
            placeholder={missing ? t("workflows.missingBot") : t("workflows.editor.pickBot")}
            onValueChange={(botId) => props.onChange({ botId })}
            options={bots.map((b) => ({ value: b.id, label: b.name }))}
            className="min-w-40 flex-1"
          />
        ) : (
          <span className="flex flex-1 items-center gap-1.5 text-small text-muted">
            <Eye className="size-4" strokeWidth={1.5} aria-hidden="true" />
            {t("workflows.runs.reviewStep", { number })}
          </span>
        )}
        <div className="ml-auto flex items-center">
          <IconButton
            label={t("workflows.editor.moveUp", { number })}
            disabled={index === 0}
            onClick={() => props.onMove(-1)}
          >
            <ArrowUp className="size-4" strokeWidth={1.5} aria-hidden="true" />
          </IconButton>
          <IconButton
            label={t("workflows.editor.moveDown", { number })}
            disabled={index === count - 1}
            onClick={() => props.onMove(1)}
          >
            <ArrowDown className="size-4" strokeWidth={1.5} aria-hidden="true" />
          </IconButton>
          <IconButton
            label={t("workflows.editor.remove", { number })}
            disabled={count === 1}
            onClick={props.onRemove}
          >
            <Trash2 className="size-4" strokeWidth={1.5} aria-hidden="true" />
          </IconButton>
        </div>
      </div>
      <label htmlFor={instructionId} className="sr-only">
        {t("workflows.editor.instruction", { number })}
      </label>
      <Textarea
        id={instructionId}
        rows={2}
        value={step.instruction}
        maxLength={WORKFLOW_LIMITS.instruction}
        placeholder={
          step.kind === "bot"
            ? t("workflows.editor.instructionPlaceholder")
            : t("workflows.editor.reviewPlaceholder")
        }
        onChange={(e) => props.onChange({ instruction: e.target.value })}
        data-testid={`workflow-step-${index}-instruction`}
      />
      {bot && step.kind === "bot" ? (
        <span className="flex items-center gap-1.5 text-caption text-faint">
          <BotAvatar shape={bot.avatar.shape} color={bot.avatar.color} size={16} />
          {bot.name}
        </span>
      ) : null}
    </li>
  );
}

function EditorBody(props: { workflow: Workflow | null; onDone: () => void }) {
  const { workflow } = props;
  const { bots } = useBots();
  const visibleBots = useMemo(() => bots.filter((b) => !b.hidden), [bots]);
  const routine = useAppStore((s) =>
    workflow?.routineId ? (s.routines[workflow.routineId] ?? null) : null,
  );
  const tz = useAppStore((s) => s.settings?.timeZone ?? "UTC");
  const [name, setName] = useState(workflow?.name ?? "");
  const [about, setAbout] = useState(workflow?.description ?? "");
  const [steps, setSteps] = useState<StepDraft[]>(() => draftsOf(workflow));
  const initialSchedule = useMemo(() => scheduleDraftOf(routine?.schedule ?? null), [routine]);
  const [schedule, setSchedule] = useState<ScheduleDraft>(initialSchedule);
  const [busy, setBusy] = useState<"save" | "delete" | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [confirming, setConfirming] = useState(false);
  const ids = { name: useId(), about: useId(), when: useId(), time: useId(), day: useId() };

  const change = (key: string, patch: Partial<StepDraft>) =>
    setSteps((list) => list.map((s) => (s.key === key ? { ...s, ...patch } : s)));
  const move = (index: number, by: -1 | 1) =>
    setSteps((list) => {
      const next = [...list];
      const [item] = next.splice(index, 1);
      if (item) next.splice(index + by, 0, item);
      return next;
    });

  const save = async () => {
    const problem = name.trim() === "" ? t("workflows.editor.needName") : stepsProblem(steps);
    if (problem) {
      setError(problem);
      return;
    }
    setBusy("save");
    setError(null);
    try {
      const saved = await call("workflows.save", {
        ...(workflow ? { id: workflow.id } : {}),
        name: name.trim(),
        description: about.trim() === "" ? null : about.trim(),
        steps: steps.map((s) =>
          s.kind === "bot"
            ? {
                ...(s.id ? { id: s.id } : {}),
                kind: "bot" as const,
                botId: s.botId,
                instruction: s.instruction.trim(),
              }
            : {
                ...(s.id ? { id: s.id } : {}),
                kind: "review" as const,
                instruction: s.instruction.trim() === "" ? null : s.instruction.trim(),
              },
        ),
      });
      const scheduleChanged =
        schedule.kind !== initialSchedule.kind ||
        schedule.time !== initialSchedule.time ||
        schedule.day !== initialSchedule.day;
      if (scheduleChanged && schedule.kind !== "keep") {
        const next =
          schedule.kind === "off"
            ? null
            : toSchedule(
                schedule.kind === "weekly"
                  ? { kind: "weekly", day: schedule.day, time: schedule.time }
                  : { kind: schedule.kind, time: schedule.time },
                tz,
              );
        if (schedule.kind === "off" || next) {
          await call("workflows.setSchedule", { id: saved.id, schedule: next, enabled: true });
        }
      }
      await reloadWorkflows();
      props.onDone();
    } catch (e) {
      setError(
        t("workflows.editor.failed", { reason: e instanceof Error ? e.message : String(e) }),
      );
    } finally {
      setBusy(null);
    }
  };

  const remove = async () => {
    if (!workflow) return;
    setBusy("delete");
    try {
      await call("workflows.delete", { id: workflow.id });
      await reloadWorkflows();
      shell().notify(t("workflows.editor.deleted", { name: workflow.name }));
      props.onDone();
    } catch (e) {
      setError(
        t("workflows.editor.failed", { reason: e instanceof Error ? e.message : String(e) }),
      );
      setBusy(null);
    }
  };

  const scheduleOptions = [
    { value: "off", label: t("workflows.editor.off") },
    { value: "daily", label: t("workflows.editor.daily") },
    { value: "weekdays", label: t("workflows.editor.weekdays") },
    { value: "weekly", label: t("workflows.editor.weekly") },
    ...(initialSchedule.kind === "keep" && routine
      ? [{ value: "keep", label: scheduleText(routine.schedule) }]
      : []),
  ];

  return (
    <form
      className="flex flex-col gap-4"
      data-testid="workflow-editor"
      onSubmit={(e) => {
        e.preventDefault();
        void save();
      }}
    >
      <div className="grid gap-3 sm:grid-cols-2">
        <div className="flex flex-col gap-1.5">
          <label htmlFor={ids.name} className="text-caption font-medium text-muted">
            {t("workflows.editor.name")}
          </label>
          <Input
            id={ids.name}
            value={name}
            maxLength={WORKFLOW_LIMITS.name}
            placeholder={t("workflows.editor.namePlaceholder")}
            onChange={(e) => setName(e.target.value)}
            data-testid="workflow-name"
          />
        </div>
        <div className="flex flex-col gap-1.5">
          <label htmlFor={ids.about} className="text-caption font-medium text-muted">
            {t("workflows.editor.about")}
          </label>
          <Input
            id={ids.about}
            value={about}
            maxLength={WORKFLOW_LIMITS.description}
            placeholder={t("workflows.editor.aboutPlaceholder")}
            onChange={(e) => setAbout(e.target.value)}
          />
        </div>
      </div>

      <section className="flex flex-col gap-2" aria-label={t("workflows.editor.stepsTitle")}>
        <h3 className="text-section font-semibold">{t("workflows.editor.stepsTitle")}</h3>
        <ol className="flex flex-col gap-2">
          {steps.map((step, index) => (
            <StepRow
              key={step.key}
              step={step}
              index={index}
              count={steps.length}
              bots={visibleBots}
              onChange={(patch) => change(step.key, patch)}
              onMove={(by) => move(index, by)}
              onRemove={() => setSteps((list) => list.filter((s) => s.key !== step.key))}
            />
          ))}
        </ol>
        <div className="flex flex-wrap gap-2">
          <Button
            type="button"
            variant="secondary"
            disabled={steps.length >= WORKFLOW_LIMITS.steps}
            onClick={() =>
              setSteps((l) => [...l, { key: nextKey(), kind: "bot", botId: "", instruction: "" }])
            }
            data-testid="workflow-add-bot"
          >
            <BotIcon className="size-4" strokeWidth={1.5} aria-hidden="true" />
            {t("workflows.editor.addBot")}
          </Button>
          <Button
            type="button"
            variant="secondary"
            disabled={steps.length >= WORKFLOW_LIMITS.steps || steps.at(-1)?.kind === "review"}
            onClick={() =>
              setSteps((l) => [
                ...l,
                { key: nextKey(), kind: "review", botId: "", instruction: "" },
              ])
            }
            data-testid="workflow-add-review"
          >
            <Eye className="size-4" strokeWidth={1.5} aria-hidden="true" />
            {t("workflows.editor.addReview")}
          </Button>
        </div>
      </section>

      <section className="flex flex-col gap-2">
        <h3 className="text-section font-semibold">{t("workflows.editor.scheduleTitle")}</h3>
        <p className="text-small text-muted">{t("workflows.editor.scheduleHelp")}</p>
        <div className="flex flex-wrap items-end gap-3">
          <div className="flex flex-col gap-1.5">
            <label htmlFor={ids.when} className="text-caption font-medium text-muted">
              {t("workflows.editor.scheduleLabel")}
            </label>
            <Select
              id={ids.when}
              value={schedule.kind}
              onValueChange={(kind) => setSchedule((s) => ({ ...s, kind: kind as ScheduleKind }))}
              options={scheduleOptions}
              className="w-52"
            />
          </div>
          {schedule.kind === "weekly" ? (
            <div className="flex flex-col gap-1.5">
              <label htmlFor={ids.day} className="text-caption font-medium text-muted">
                {t("workflows.editor.dayLabel")}
              </label>
              <Select
                id={ids.day}
                value={String(schedule.day)}
                onValueChange={(day) => setSchedule((s) => ({ ...s, day: Number(day) }))}
                options={[1, 2, 3, 4, 5, 6, 0].map((d) => ({
                  value: String(d),
                  label: dayName(d),
                }))}
                className="w-40"
              />
            </div>
          ) : null}
          {schedule.kind === "daily" ||
          schedule.kind === "weekdays" ||
          schedule.kind === "weekly" ? (
            <div className="flex flex-col gap-1.5">
              <label htmlFor={ids.time} className="text-caption font-medium text-muted">
                {t("workflows.editor.timeLabel")}
              </label>
              <Input
                id={ids.time}
                type="time"
                value={schedule.time}
                onChange={(e) => setSchedule((s) => ({ ...s, time: e.target.value }))}
                className="w-32"
              />
            </div>
          ) : null}
        </div>
      </section>

      {error ? (
        <p role="alert" className="text-small text-danger" data-testid="workflow-error">
          {error}
        </p>
      ) : null}
      {confirming && workflow ? (
        <p className="text-small text-muted">{t("workflows.editor.deleteHelp")}</p>
      ) : null}
      <div className="flex flex-wrap items-center justify-between gap-2 pt-2">
        <div>
          {workflow ? (
            confirming ? (
              <Button
                type="button"
                variant="danger"
                busy={busy === "delete"}
                disabled={busy !== null}
                onClick={() => void remove()}
                data-testid="workflow-delete-confirm"
              >
                {t("workflows.editor.confirmDelete")}
              </Button>
            ) : (
              <Button
                type="button"
                variant="text"
                className="text-danger"
                disabled={busy !== null}
                onClick={() => setConfirming(true)}
              >
                {t("workflows.editor.delete")}
              </Button>
            )
          ) : null}
        </div>
        <div className="flex gap-2">
          <Button type="button" variant="secondary" onClick={props.onDone} disabled={busy !== null}>
            {t("workflows.editor.cancel")}
          </Button>
          <Button
            type="submit"
            variant="primary"
            busy={busy === "save"}
            disabled={busy !== null}
            data-testid="workflow-save"
          >
            {t("workflows.editor.save")}
          </Button>
        </div>
      </div>
    </form>
  );
}
