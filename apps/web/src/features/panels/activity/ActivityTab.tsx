import type { Bot, Run, TeamExchange } from "@kivobot/contracts";
import { Button, cn } from "@kivobot/ui";
import {
  ArrowDownLeft,
  ArrowUpRight,
  Ban,
  Check,
  CircleAlert,
  CircleDashed,
  Clock,
  Hourglass,
  type LucideIcon,
  MessageSquare,
} from "lucide-react";
import { useMemo } from "react";
import { t } from "../../../copy/en";
import { useAppStore, useRun } from "../../../hooks";
import { TOOL_ICONS } from "../../chat/activity/toolIcons";
import { timeLabel } from "../../chat/logic/format";
import { type Load, useLatestRunId, useOnline, useTeamLog } from "../data/hooks";
import {
  codeWords,
  durationWords,
  type RunStep,
  runStatusWord,
  runSteps,
  type StepState,
} from "../logic/words";
import { InlineError, ListSkeleton, ReadOnlyNote, Section } from "../parts";
import { type ShowInChat, useShowInChat } from "../store";

const ACTIVE: Run["status"][] = [
  "queued",
  "starting",
  "running",
  "waiting_approval",
  "waiting_user",
];

export type RunLoad =
  | { state: "loading" }
  | { state: "empty" }
  | { state: "error"; reason: string }
  | { state: "ready"; run: Run; steps: RunStep[] };

/** The Activity tab: a timeline of the current or last run, and recent exchanges. */
export function ActivityTab(props: { bot: Bot }) {
  const { bot } = props;
  const latest = useLatestRunId(bot.id);
  const { run, items, error } = useRun(latest.runId);
  const approvals = useAppStore((s) => s.approvals);
  const questions = useAppStore((s) => s.questions);
  const bots = useAppStore((s) => s.bots);
  const exchanges = useTeamLog(bot.id);
  const showInChat = useShowInChat();
  const online = useOnline();

  const steps = useMemo(
    () =>
      runSteps(
        items.filter((i) => !i.fromHelper),
        { approvals, questions },
      ),
    [items, approvals, questions],
  );
  let load: RunLoad;
  if (latest.loading) load = { state: "loading" };
  else if (latest.runId === null) load = { state: "empty" };
  else if (run) load = { state: "ready", run, steps };
  else if (error) load = { state: "error", reason: error };
  else load = { state: "loading" };

  const names = Object.fromEntries(Object.values(bots).map((b) => [b.id, b.name]));
  return (
    <ActivityView
      botId={bot.id}
      botName={bot.name}
      online={online}
      run={load}
      exchanges={exchanges}
      names={names}
      showInChat={showInChat}
    />
  );
}

/** The tab's view, from data alone, so every state can be drawn in a test. */
export function ActivityView(props: {
  botId: string;
  botName: string;
  online: boolean;
  run: RunLoad;
  exchanges: Load<TeamExchange[]>;
  names: Record<string, string>;
  showInChat: ShowInChat | null;
  now?: Date;
}) {
  const { run } = props;
  return (
    <div className="flex flex-col gap-6" data-testid="activity-tab">
      {props.online ? null : <ReadOnlyNote />}
      {run.state === "loading" ? (
        <ListSkeleton label={t("panels.activity.loading")} rows={4} testId="activity-loading" />
      ) : run.state === "empty" ? (
        <p className="text-small text-muted" data-testid="activity-empty">
          {t("panels.activity.empty", { name: props.botName })}
        </p>
      ) : run.state === "error" ? (
        <InlineError
          text={t("panels.couldNotLoad", { reason: run.reason })}
          testId="activity-error"
        />
      ) : (
        <RunTimeline
          run={run.run}
          steps={run.steps}
          botId={props.botId}
          showInChat={props.showInChat}
          now={props.now}
        />
      )}
      <Section title={t("panels.activity.exchanges")}>
        <Exchanges
          botId={props.botId}
          botName={props.botName}
          load={props.exchanges}
          names={props.names}
        />
      </Section>
    </div>
  );
}

function RunTimeline(props: {
  run: Run;
  steps: RunStep[];
  botId: string;
  showInChat: ShowInChat | null;
  now: Date | undefined;
}) {
  const { run } = props;
  const active = ACTIVE.includes(run.status);
  const started = run.startedAt ?? run.queuedAt;
  const ended = run.endedAt ? Date.parse(run.endedAt) : (props.now ?? new Date()).getTime();
  const took = durationWords(ended - Date.parse(started));
  const title = active ? t("panels.activity.runTitle") : t("panels.activity.lastRunTitle");
  return (
    <section aria-label={title} className="flex flex-col gap-3" data-testid="activity-run">
      <div className="flex flex-col gap-1 rounded-card bg-surface-2 px-3 py-2">
        <div className="flex items-center gap-2">
          <h3 className="flex-1 text-body font-semibold">{title}</h3>
          <span role="status" className="text-small font-medium" data-testid="activity-run-status">
            {runStatusWord(run.status)}
          </span>
        </div>
        <p className="text-small text-muted">
          {t(`panels.activity.trigger.${run.trigger}`)}
          {" · "}
          {t("panels.activity.started", { time: timeLabel(started) })}
          {run.endedAt ? ` · ${t("panels.activity.took", { time: took })}` : ""}
        </p>
        {run.error ? <p className="text-small text-danger">{run.error.message}</p> : null}
      </div>
      {props.steps.length === 0 ? (
        <p className="text-small text-muted">{t("panels.activity.noSteps")}</p>
      ) : (
        <ol
          aria-label={t("panels.activity.steps")}
          className="flex flex-col"
          data-testid="activity-steps"
        >
          {props.steps.map((step, i) => (
            <StepRow
              key={step.id}
              step={step}
              last={i === props.steps.length - 1}
              onShow={props.showInChat ? () => props.showInChat?.(props.botId, step.id) : null}
            />
          ))}
        </ol>
      )}
    </section>
  );
}

const STATE_ICON: Record<StepState, { icon: LucideIcon; tone: string }> = {
  running: { icon: CircleDashed, tone: "text-accent" },
  done: { icon: Check, tone: "text-success" },
  allowed: { icon: Check, tone: "text-success" },
  answered: { icon: Check, tone: "text-success" },
  failed: { icon: CircleAlert, tone: "text-danger" },
  denied: { icon: Ban, tone: "text-danger" },
  waiting: { icon: Hourglass, tone: "text-warning" },
  expired: { icon: Clock, tone: "text-muted" },
  cancelled: { icon: Ban, tone: "text-muted" },
};

function StepRow(props: { step: RunStep; last: boolean; onShow: (() => void) | null }) {
  const { step } = props;
  const KindIcon = step.toolKind ? TOOL_ICONS[step.toolKind] : MessageSquare;
  const state = STATE_ICON[step.state];
  const StateIcon = state.icon;
  const stateWord = t(`panels.activity.stepState.${step.state}`);
  return (
    <li className="relative flex gap-3 pb-3" data-testid="activity-step" data-state={step.state}>
      {props.last ? null : (
        <span className="absolute top-6 bottom-0 left-3 w-px bg-border" aria-hidden="true" />
      )}
      <span className="flex size-6 shrink-0 items-center justify-center rounded-full bg-surface-2">
        <KindIcon className="size-3.5 text-muted" strokeWidth={1.5} aria-hidden="true" />
      </span>
      <div className="flex min-w-0 flex-1 flex-col">
        <span className="text-caption text-muted">{step.kind}</span>
        <span className="text-small break-words">{step.title || step.kind}</span>
        <span className="flex flex-wrap items-center gap-x-2 text-caption text-muted">
          <span className={cn("inline-flex items-center gap-1", state.tone)}>
            <StateIcon className="size-3.5" strokeWidth={1.5} aria-hidden="true" />
            {stateWord}
          </span>
          {step.durationMs !== null ? (
            <span className="tabular-nums">{durationWords(step.durationMs)}</span>
          ) : null}
          {props.onShow ? (
            <Button variant="text" className="text-caption" onClick={props.onShow}>
              {t("panels.activity.showInChat")}
            </Button>
          ) : null}
        </span>
      </div>
    </li>
  );
}

function Exchanges(props: {
  botId: string;
  botName: string;
  load: Load<TeamExchange[]>;
  names: Record<string, string>;
}) {
  const { load } = props;
  if (load.state === "loading") {
    return (
      <ListSkeleton
        label={t("panels.activity.exchangesLoading")}
        rows={2}
        testId="exchanges-loading"
      />
    );
  }
  if (load.state === "error") {
    return (
      <InlineError
        text={t("panels.couldNotLoad", { reason: codeWords(load.reason) })}
        onRetry={load.retry}
        testId="exchanges-error"
      />
    );
  }
  if (load.data.length === 0) {
    return (
      <p className="text-small text-muted" data-testid="exchanges-empty">
        {t("panels.activity.exchangesEmpty", { name: props.botName })}
      </p>
    );
  }
  const nameOf = (id: string) => props.names[id] ?? t("panels.activity.unknownBot");
  return (
    <ul className="flex flex-col gap-2" data-testid="exchanges">
      {load.data.map((ex) => {
        const outgoing = ex.fromBotId === props.botId;
        const other = nameOf(outgoing ? ex.toBotId : ex.fromBotId);
        const Arrow = outgoing ? ArrowUpRight : ArrowDownLeft;
        return (
          <li
            key={ex.id}
            className="flex flex-col gap-1 rounded-card bg-surface-2 px-3 py-2"
            data-testid="exchange"
          >
            <span className="flex items-center gap-1.5 text-caption text-muted">
              <Arrow className="size-3.5" strokeWidth={1.5} aria-hidden="true" />
              <span className="flex-1">
                {outgoing
                  ? t("panels.activity.asked", { name: props.botName, other })
                  : t("panels.activity.askedBy", { name: props.botName, other })}
              </span>
              <span className="tabular-nums">{timeLabel(ex.askedAt)}</span>
            </span>
            <p className="text-small break-words">{ex.text}</p>
            {ex.reply ? (
              <p className="border-l-2 border-border pl-2 text-small text-muted break-words">
                {ex.reply}
              </p>
            ) : null}
            <span className="text-caption text-muted">
              {t(`panels.activity.exchangeStatus.${ex.status}`)}
              {ex.repliedLate ? ` · ${t("panels.activity.replyLate")}` : ""}
            </span>
          </li>
        );
      })}
    </ul>
  );
}
