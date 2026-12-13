import type { Workflow } from "@kivobot/contracts";
import { BotAvatar, Button, Skeleton } from "@kivobot/ui";
import { useState } from "react";
import { call } from "../../client/rpc";
import { t } from "../../copy/en";
import { useBots, useRoutines } from "../../hooks";
import { useAppStore } from "../../state/store";
import { SettingsRow, settingsCardClass } from "../settings/SettingsRow";
import { shell } from "../shell/store";
import { PaneSection } from "../skills/PaneSection";
import { RunTimeline } from "./RunTimeline";
import { openRunOf, useWorkflows } from "./useWorkflows";
import { openWorkflowEditor, WorkflowEditor } from "./WorkflowEditor";

// Settings → Workflows (M2, T43): saved jobs for several bots, with Run now, Edit, and the
// schedule in words; then the recent runs, each as a timeline of its steps.

/** Row titles, for the search box. */
export const WORKFLOWS_ROWS = [
  t("workflows.title"),
  t("workflows.newWorkflow"),
  t("workflows.runs.title"),
];

function firstBotOf(workflow: Workflow): string | null {
  const first = workflow.steps[0];
  return first?.kind === "bot" ? first.botId : null;
}

function WorkflowRow({ workflow, running }: { workflow: Workflow; running: boolean }) {
  const { byId } = useBots();
  // The schedule is a routine of the first bot: load that bot's routines to name it.
  useRoutines(workflow.routineId ? firstBotOf(workflow) : null);
  const routine = useAppStore((s) =>
    workflow.routineId ? (s.routines[workflow.routineId] ?? null) : null,
  );
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const missing = workflow.steps.some((s) => s.kind === "bot" && !byId[s.botId]);
  const botIds = [...new Set(workflow.steps.flatMap((s) => (s.kind === "bot" ? [s.botId] : [])))];
  const count = workflow.steps.length;
  const when = routine
    ? routine.enabled
      ? t("workflows.scheduled", { schedule: routine.scheduleText })
      : t("workflows.scheduledOff", { schedule: routine.scheduleText })
    : t("workflows.scheduleOff");

  const run = async () => {
    setBusy(true);
    setError(null);
    try {
      await call("workflows.run", { id: workflow.id });
      shell().notify(t("workflows.started", { name: workflow.name }));
    } catch (e) {
      setError(t("workflows.runFailed", { reason: e instanceof Error ? e.message : String(e) }));
    } finally {
      setBusy(false);
    }
  };

  return (
    <SettingsRow
      plain
      title={workflow.name}
      help={
        <span className="flex flex-col gap-1" data-testid={`workflow-row-${workflow.id}`}>
          {workflow.description ? <span>{workflow.description}</span> : null}
          <span className="flex flex-wrap items-center gap-x-2 gap-y-1 text-caption text-faint">
            <span className="flex -space-x-1" aria-hidden="true">
              {botIds.slice(0, 5).map((id) => {
                const bot = byId[id];
                return bot ? (
                  <BotAvatar key={id} shape={bot.avatar.shape} color={bot.avatar.color} size={16} />
                ) : null;
              })}
            </span>
            <span>{count === 1 ? t("workflows.oneStep") : t("workflows.steps", { count })}</span>
            <span aria-hidden="true">·</span>
            <span data-testid="workflow-schedule">{when}</span>
          </span>
          {missing ? <span className="text-danger">{t("workflows.missingBot")}</span> : null}
          {error ? (
            <span role="alert" className="text-danger">
              {error}
            </span>
          ) : null}
        </span>
      }
    >
      <Button
        variant="secondary"
        aria-label={t("workflows.editLabel", { name: workflow.name })}
        onClick={() => openWorkflowEditor(workflow)}
        data-testid={`workflow-edit-${workflow.id}`}
      >
        {t("workflows.edit")}
      </Button>
      <Button
        variant="secondary"
        busy={busy}
        disabled={running || missing}
        aria-label={t("workflows.runLabel", { name: workflow.name })}
        onClick={() => void run()}
        data-testid={`workflow-run-now-${workflow.id}`}
      >
        {running ? t("workflows.running") : t("workflows.runNow")}
      </Button>
    </SettingsRow>
  );
}

export function WorkflowsPane() {
  const { workflows, runs, error, reload } = useWorkflows();
  return (
    <div className="flex flex-col gap-6" data-testid="workflows-pane">
      <PaneSection
        title={t("workflows.title")}
        help={t("workflows.help")}
        actions={
          <Button
            variant="primary"
            onClick={() => openWorkflowEditor(null)}
            data-testid="workflow-new"
          >
            {t("workflows.newWorkflow")}
          </Button>
        }
      >
        <div className="contents" data-testid="workflow-list">
          {error && workflows === null ? (
            <SettingsRow
              plain
              title={t("workflows.title")}
              help={
                <span role="alert" className="text-danger">
                  {t("workflows.loadFailed", { reason: error })}
                </span>
              }
            >
              <Button variant="text" onClick={reload}>
                {t("workflows.retry")}
              </Button>
            </SettingsRow>
          ) : workflows === null ? (
            <SettingsRow
              plain
              title={t("workflows.title")}
              help={<Skeleton className="h-4 w-64" />}
            >
              <span className="sr-only">{t("workflows.loading")}</span>
            </SettingsRow>
          ) : workflows.length === 0 ? (
            <SettingsRow plain title={t("workflows.empty")} />
          ) : (
            workflows.map((w) => (
              <WorkflowRow key={w.id} workflow={w} running={openRunOf(runs, w.id) !== null} />
            ))
          )}
        </div>
      </PaneSection>

      {runs && runs.length > 0 ? (
        <section className="flex flex-col gap-2.5" data-testid="workflow-runs">
          <div className="flex flex-col px-1">
            <h3 className="text-section font-semibold">{t("workflows.runs.title")}</h3>
            <p className="text-small text-muted">{t("workflows.runs.help")}</p>
          </div>
          <div className={`flex flex-col divide-y divide-border ${settingsCardClass}`}>
            {runs.map((run) => (
              <RunTimeline key={run.id} run={run} />
            ))}
          </div>
        </section>
      ) : null}
      <WorkflowEditor />
    </div>
  );
}
