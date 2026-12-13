import type { WorkflowRun, WorkflowStepRun } from "@kivobot/contracts";
import { BotAvatar, Button, cn } from "@kivobot/ui";
import {
  CircleCheck,
  CircleDashed,
  CircleStop,
  CircleX,
  Eye,
  LoaderCircle,
  type LucideIcon,
  Undo2,
} from "lucide-react";
import { useState } from "react";
import { call } from "../../client/rpc";
import { t } from "../../copy/en";
import { useBots } from "../../hooks";
import { revealRun } from "../chat";
import { dayLabel, timeLabel } from "../chat/logic/format";
import { WIDE_MIN, widthClassFor } from "../shell/layout";
import { shell } from "../shell/store";

// One workflow run as a timeline (M2, T43): each step with its bot, its state in words and
// an icon, how often it ran, its reply, and a link to the step's run in the bot's chat.

const STEP_ICON: Record<WorkflowStepRun["status"], LucideIcon> = {
  pending: CircleDashed,
  running: LoaderCircle,
  waiting_review: Eye,
  done: CircleCheck,
  sent_back: Undo2,
  failed: CircleX,
  stopped: CircleStop,
};

const STEP_TONE: Partial<Record<WorkflowStepRun["status"], string>> = {
  waiting_review: "text-warning",
  done: "text-success",
  failed: "text-danger",
};

const RUN_ICON: Record<WorkflowRun["status"], LucideIcon> = {
  running: LoaderCircle,
  waiting_review: Eye,
  completed: CircleCheck,
  failed: CircleX,
  stopped: CircleStop,
};

function startedWords(iso: string): string {
  const day = dayLabel(iso, new Date(), {
    today: t("undo.recent.today"),
    yesterday: t("undo.recent.yesterday"),
  });
  return t("workflows.runs.startedAt", { when: `${day}, ${timeLabel(iso)}` });
}

/** Opens a step's run in its bot's chat, and closes Settings so the chat shows. */
async function openStep(botId: string, runId: string): Promise<void> {
  shell().closeSettings();
  shell().openBot(botId);
  if (widthClassFor(globalThis.innerWidth ?? WIDE_MIN) !== "wide") shell().setPanel(false);
  const found = await revealRun(botId, runId);
  if (!found) shell().notify(t("search.notFound"));
}

export function RunTimeline({ run }: { run: WorkflowRun }) {
  const { byId } = useBots();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const open = run.status === "running" || run.status === "waiting_review";
  const RunIcon = RUN_ICON[run.status];

  const stop = async () => {
    setBusy(true);
    setError(null);
    try {
      await call("workflows.stop", { id: run.id });
    } catch (e) {
      setError(
        t("workflows.runs.stopFailed", { reason: e instanceof Error ? e.message : String(e) }),
      );
    } finally {
      setBusy(false);
    }
  };

  return (
    <article
      className="flex flex-col gap-3 px-4 py-3"
      aria-label={run.workflowName}
      data-testid={`workflow-run-${run.id}`}
      data-status={run.status}
    >
      <header className="flex flex-wrap items-center gap-x-3 gap-y-1">
        <span className="text-body font-medium">{run.workflowName}</span>
        <span
          className={cn(
            "flex items-center gap-1 text-small",
            run.status === "failed"
              ? "text-danger"
              : run.status === "waiting_review"
                ? "text-warning"
                : "text-muted",
          )}
          data-testid="workflow-run-status"
        >
          <RunIcon
            className={cn("size-4", run.status === "running" && "motion-safe:animate-spin")}
            strokeWidth={1.5}
            aria-hidden="true"
          />
          {t(`workflows.runs.status.${run.status}`)}
        </span>
        <span className="text-caption text-faint tabular-nums">
          {startedWords(run.startedAt)}
          {run.trigger === "routine" ? ` · ${t("workflows.runs.byRoutine")}` : ""}
        </span>
        {open ? (
          <Button
            variant="text"
            className="ml-auto"
            busy={busy}
            aria-label={t("workflows.runs.stopLabel", { name: run.workflowName })}
            onClick={() => void stop()}
            data-testid="workflow-run-stop"
          >
            {t("workflows.runs.stop")}
          </Button>
        ) : null}
      </header>
      {run.error && !open ? <p className="text-small text-muted">{run.error}</p> : null}
      {error ? (
        <p role="alert" className="text-small text-danger">
          {error}
        </p>
      ) : null}
      <ol className="flex flex-col">
        {run.steps.map((step, index) => {
          const number = index + 1;
          const bot = step.botId ? byId[step.botId] : undefined;
          const Icon = STEP_ICON[step.status];
          const lastRun = step.runIds.at(-1);
          const label =
            step.kind === "review"
              ? t("workflows.runs.reviewStep", { number })
              : t("workflows.runs.botStep", { number, bot: bot?.name ?? "?" });
          return (
            <li
              key={step.stepId}
              className="relative flex gap-3 pb-3 last:pb-0 not-last:before:absolute not-last:before:top-6 not-last:before:bottom-0 not-last:before:left-[9px] not-last:before:w-px not-last:before:bg-border"
              data-testid={`workflow-run-step-${index}`}
              data-status={step.status}
            >
              <Icon
                className={cn(
                  "mt-0.5 size-5 shrink-0 bg-(--card)",
                  STEP_TONE[step.status] ?? "text-muted",
                  step.status === "running" && "motion-safe:animate-spin",
                )}
                strokeWidth={1.5}
                aria-hidden="true"
              />
              <div className="flex min-w-0 flex-1 flex-col gap-1">
                <div className="flex flex-wrap items-center gap-x-2 gap-y-1">
                  {bot && step.kind === "bot" ? (
                    <BotAvatar shape={bot.avatar.shape} color={bot.avatar.color} size={18} />
                  ) : null}
                  <span className="text-small font-medium">{label}</span>
                  <span className="text-caption text-muted">
                    {t(`workflows.runs.step.${step.status}`)}
                  </span>
                  {step.runIds.length > 1 ? (
                    <span className="text-caption text-faint">
                      {t("workflows.runs.attempts", { count: step.runIds.length })}
                    </span>
                  ) : null}
                  {bot && lastRun && step.kind === "bot" ? (
                    <Button
                      variant="text"
                      className="ml-auto"
                      aria-label={t("workflows.runs.openLabel", { number, bot: bot.name })}
                      onClick={() => void openStep(bot.id, lastRun)}
                    >
                      {t("workflows.runs.open")}
                    </Button>
                  ) : null}
                </div>
                {step.output && step.kind === "bot" ? (
                  <p className="line-clamp-2 text-small break-words whitespace-pre-line text-muted">
                    {step.output}
                  </p>
                ) : null}
                {step.error ? <p className="text-small text-danger">{step.error}</p> : null}
              </div>
            </li>
          );
        })}
      </ol>
    </article>
  );
}
