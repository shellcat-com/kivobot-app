import {
  type Bot,
  LIMITS,
  type MissedPolicy,
  type Routine,
  type RoutineSchedule,
} from "@kivobot/contracts";
import { Button, Dialog, Input, Select, Textarea } from "@kivobot/ui";
import { useId, useMemo, useState } from "react";
import { t } from "../../../copy/en";
import { routineActions } from "../data/hooks";
import {
  CHOICE_KINDS,
  type ChoiceKind,
  cronProblem,
  dayName,
  defaultOnce,
  fromSchedule,
  nextRuns,
  parseClock,
  type ScheduleChoice,
  scheduleText,
  toSchedule,
  whenInZone,
} from "../logic/schedule";
import { reasonOf } from "../logic/words";
import { DiscardDialog } from "../parts";

export interface RoutineDraft {
  name: string;
  instruction: string;
  kind: ChoiceKind;
  time: string;
  day: number;
  minute: number;
  date: string;
  expr: string;
  missedPolicy: MissedPolicy;
}

/** A blank draft, or one filled from a saved routine. */
export function draftFrom(routine: Routine | null, tz: string, now: Date): RoutineDraft {
  const once = defaultOnce(now, tz);
  const base: RoutineDraft = {
    name: "",
    instruction: "",
    kind: "weekdays",
    time: "09:00",
    day: 1,
    minute: 0,
    date: once.date,
    expr: "0 9 * * 1-5",
    missedPolicy: "skip",
  };
  if (!routine) return base;
  const choice = fromSchedule(routine.schedule);
  const draft: RoutineDraft = {
    ...base,
    name: routine.name,
    instruction: routine.instruction,
    kind: choice.kind,
    missedPolicy: routine.missedPolicy,
    expr: routine.schedule.kind === "cron" ? routine.schedule.expr : base.expr,
  };
  switch (choice.kind) {
    case "daily":
    case "weekdays":
      return { ...draft, time: choice.time };
    case "weekly":
      return { ...draft, time: choice.time, day: choice.day };
    case "hourly":
      return { ...draft, minute: choice.minute };
    case "once":
      return { ...draft, date: choice.date, time: choice.time };
    case "custom":
      return { ...draft, expr: choice.expr };
  }
}

export function choiceOf(draft: RoutineDraft): ScheduleChoice {
  switch (draft.kind) {
    case "daily":
    case "weekdays":
      return { kind: draft.kind, time: draft.time };
    case "weekly":
      return { kind: "weekly", day: draft.day, time: draft.time };
    case "hourly":
      return { kind: "hourly", minute: draft.minute };
    case "once":
      return { kind: "once", date: draft.date, time: draft.time };
    case "custom":
      return { kind: "custom", expr: draft.expr };
  }
}

export interface DraftCheck {
  schedule: RoutineSchedule | null;
  words: string | null;
  preview: string[];
  errors: { name?: string; instruction?: string; schedule?: string };
  ok: boolean;
}

/** Checks a draft and previews its next three runs. Pure, so tests can call it. */
export function checkDraft(draft: RoutineDraft, tz: string, now: Date): DraftCheck {
  const errors: DraftCheck["errors"] = {};
  const name = draft.name.trim();
  if (!name) errors.name = t("panels.editor.nameEmpty");
  else if (name.length > LIMITS.routineName) {
    errors.name = t("panels.details.tooLong", { max: LIMITS.routineName });
  }
  if (!draft.instruction.trim()) errors.instruction = t("panels.editor.instructionEmpty");
  else if (draft.instruction.length > LIMITS.routineInstruction) {
    errors.instruction = t("panels.details.tooLong", { max: LIMITS.routineInstruction });
  }
  const choice = choiceOf(draft);
  const schedule = toSchedule(choice, tz);
  let preview: string[] = [];
  if (!schedule) {
    // A cron expression croner refuses: say why, in croner's words.
    const reason = draft.kind === "custom" ? cronProblem(draft.expr, tz) : null;
    errors.schedule = reason
      ? t("panels.editor.cronInvalid", { reason })
      : t("panels.editor.previewInvalid");
  } else {
    preview = nextRuns(schedule, now, 3);
    if (schedule.kind === "once" && preview.length === 0)
      errors.schedule = t("panels.editor.dateInPast");
  }
  return {
    schedule,
    words: schedule ? scheduleText(schedule) : null,
    preview,
    errors,
    ok: Object.keys(errors).length === 0,
  };
}

const whenWords = (word: string, vars: Record<string, string | number>) =>
  t(`chat.when.${word}` as never, vars);

/**
 * Create or edit a routine (master plan 4.10): a name, the instruction, a schedule picked
 * from plain choices (or a cron expression), what happens to a missed run, and a preview
 * of the next three run times on the routine's own clock. The caller keeps the draft, so it
 * outlives the dialog. Esc, a click outside, and Cancel ask before a changed draft goes.
 */
export function RoutineEditor(props: {
  bot: Bot;
  routine: Routine | null;
  timeZone: string;
  /** What the user changed so far, or null for the routine as saved. */
  draft: RoutineDraft | null;
  onDraft: (draft: RoutineDraft) => void;
  onClose: () => void;
  onSaved: (routine: Routine) => void;
}) {
  const now = useMemo(() => new Date(), []);
  const [initial] = useState<RoutineDraft>(() => draftFrom(props.routine, props.timeZone, now));
  const draft = props.draft ?? initial;
  const changed = JSON.stringify(draft) !== JSON.stringify(initial);
  const [asking, setAsking] = useState(false);
  const [touched, setTouched] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const id = useId();
  const check = checkDraft(draft, props.timeZone, now);
  const set = <K extends keyof RoutineDraft>(key: K, value: RoutineDraft[K]) =>
    props.onDraft({ ...draft, [key]: value });
  const close = () => {
    if (busy || asking) return;
    if (changed) setAsking(true);
    else props.onClose();
  };

  const submit = async () => {
    setTouched(true);
    if (!check.ok || !check.schedule) return;
    setBusy(true);
    setError(null);
    try {
      const fields = {
        name: draft.name.trim(),
        instruction: draft.instruction.trim(),
        schedule: check.schedule,
        missedPolicy: draft.missedPolicy,
      };
      const saved = props.routine
        ? await routineActions.update({ id: props.routine.id, ...fields })
        : await routineActions.create({ botId: props.bot.id, enabled: true, ...fields });
      props.onSaved(saved);
    } catch (e) {
      setError(t("panels.couldNotSave", { reason: reasonOf(e) }));
    } finally {
      setBusy(false);
    }
  };

  const show = (key: keyof DraftCheck["errors"]) => (touched ? check.errors[key] : undefined);
  const timeField = (
    <Field label={t("panels.editor.time")} id={`${id}-time`}>
      <Input
        id={`${id}-time`}
        type="time"
        value={draft.time}
        onChange={(e) => set("time", e.target.value)}
        invalid={parseClock(draft.time) === null}
        data-testid="routine-time"
      />
    </Field>
  );

  return (
    <Dialog
      open
      onOpenChange={(open) => {
        if (!open) close();
      }}
      title={
        props.routine
          ? t("panels.editor.editTitle", { routine: props.routine.name })
          : t("panels.editor.newTitle", { name: props.bot.name })
      }
      closeLabel={t("panels.cancel")}
      footer={
        <>
          <Button variant="secondary" onClick={close} disabled={busy}>
            {t("panels.cancel")}
          </Button>
          <Button
            variant="primary"
            busy={busy}
            onClick={() => void submit()}
            data-testid="routine-save"
          >
            {props.routine ? t("panels.editor.save") : t("panels.editor.create")}
          </Button>
        </>
      }
    >
      <form
        className="flex flex-col gap-4"
        data-testid="routine-editor"
        onSubmit={(e) => {
          e.preventDefault();
          void submit();
        }}
      >
        <Field label={t("panels.editor.name")} id={`${id}-name`} error={show("name")}>
          <Input
            id={`${id}-name`}
            value={draft.name}
            placeholder={t("panels.editor.namePlaceholder")}
            onChange={(e) => set("name", e.target.value)}
            invalid={show("name") !== undefined}
            data-testid="routine-name"
          />
        </Field>
        <Field
          label={t("panels.editor.instruction", { name: props.bot.name })}
          id={`${id}-instruction`}
          error={show("instruction")}
        >
          <Textarea
            id={`${id}-instruction`}
            rows={3}
            value={draft.instruction}
            placeholder={t("panels.editor.instructionPlaceholder")}
            onChange={(e) => set("instruction", e.target.value)}
            invalid={show("instruction") !== undefined}
            data-testid="routine-instruction"
          />
        </Field>
        <div className="grid grid-cols-2 gap-3">
          <Field label={t("panels.editor.repeat")} id={`${id}-repeat`}>
            <Select
              id={`${id}-repeat`}
              value={draft.kind}
              options={CHOICE_KINDS.map((k) => ({
                value: k,
                label: t(`panels.editor.choices.${k}`),
              }))}
              onValueChange={(v) => set("kind", v as ChoiceKind)}
              className="w-full"
            />
          </Field>
          {draft.kind === "daily" || draft.kind === "weekdays" ? timeField : null}
          {draft.kind === "weekly" ? (
            <>
              <Field label={t("panels.editor.day")} id={`${id}-day`}>
                <Select
                  id={`${id}-day`}
                  value={String(draft.day)}
                  options={[1, 2, 3, 4, 5, 6, 0].map((d) => ({
                    value: String(d),
                    label: dayName(d),
                  }))}
                  onValueChange={(v) => set("day", Number(v))}
                  className="w-full"
                />
              </Field>
              {timeField}
            </>
          ) : null}
          {draft.kind === "hourly" ? (
            <Field label={t("panels.editor.minute")} id={`${id}-minute`}>
              <Input
                id={`${id}-minute`}
                type="number"
                min={0}
                max={59}
                value={draft.minute}
                onChange={(e) => set("minute", Number(e.target.value))}
              />
            </Field>
          ) : null}
          {draft.kind === "once" ? (
            <>
              <Field label={t("panels.editor.date")} id={`${id}-date`}>
                <Input
                  id={`${id}-date`}
                  type="date"
                  value={draft.date}
                  onChange={(e) => set("date", e.target.value)}
                />
              </Field>
              {timeField}
            </>
          ) : null}
        </div>
        {draft.kind === "custom" ? (
          <Field
            label={t("panels.editor.cron")}
            id={`${id}-cron`}
            help={t("panels.editor.cronHelp")}
          >
            <Input
              id={`${id}-cron`}
              value={draft.expr}
              className="font-code text-code"
              spellCheck={false}
              onChange={(e) => set("expr", e.target.value)}
              invalid={check.schedule === null}
              data-testid="routine-cron"
            />
          </Field>
        ) : null}
        <Field label={t("panels.routines.missed")} id={`${id}-missed`}>
          <Select
            id={`${id}-missed`}
            value={draft.missedPolicy}
            options={[
              { value: "skip", label: t("panels.routines.missedSkip") },
              { value: "run_once", label: t("panels.routines.missedRunOnce") },
            ]}
            onValueChange={(v) => set("missedPolicy", v as MissedPolicy)}
            className="w-full"
          />
        </Field>
        <section
          aria-label={t("panels.editor.preview")}
          className="flex flex-col gap-1 rounded-card bg-surface-2 px-3 py-2"
          data-testid="routine-preview"
        >
          <h4 className="text-caption font-medium text-muted">{t("panels.editor.preview")}</h4>
          {check.words ? <p className="text-small font-medium">{check.words}</p> : null}
          {check.errors.schedule ? (
            <p className="text-small text-danger" role="alert">
              {check.errors.schedule}
            </p>
          ) : check.preview.length === 0 ? (
            <p className="text-small text-muted">{t("panels.editor.previewNone")}</p>
          ) : (
            <ol className="flex flex-col text-small">
              {check.preview.map((at) => (
                <li key={at} className="tabular-nums">
                  {capital(whenInZone(at, now, props.timeZone, whenWords))}
                </li>
              ))}
            </ol>
          )}
          <p className="text-caption text-muted">
            {t("panels.editor.timeZone", { tz: props.timeZone })}
          </p>
        </section>
        {error ? (
          <p role="alert" className="text-small text-danger">
            {error}
          </p>
        ) : null}
        <button type="submit" hidden aria-hidden="true" tabIndex={-1} />
      </form>
      <DiscardDialog open={asking} onKeep={() => setAsking(false)} onDiscard={props.onClose} />
    </Dialog>
  );
}

const capital = (text: string) => text.charAt(0).toUpperCase() + text.slice(1);

function Field(props: {
  label: string;
  id: string;
  help?: string;
  error?: string | undefined;
  children: React.ReactNode;
}) {
  return (
    <div className="flex flex-col gap-1.5">
      <label htmlFor={props.id} className="text-caption font-medium text-muted">
        {props.label}
      </label>
      {props.children}
      {props.help ? <p className="text-small text-muted">{props.help}</p> : null}
      {props.error ? <p className="text-small text-danger">{props.error}</p> : null}
    </div>
  );
}
