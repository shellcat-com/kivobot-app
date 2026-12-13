import type { HelperItem } from "@kivobot/contracts";
import { cn } from "@kivobot/ui";
import { ChevronRight } from "lucide-react";
import { AnimatePresence, motion } from "motion/react";
import { useId } from "react";
import { t } from "../../copy/en";
import { useConnectionStatus } from "../../hooks";
import type { ItemRendererProps } from "../chat";
import { HelperTranscript } from "./HelperTranscript";
import {
  useEndedRunDetails,
  useHelperModel,
  useHelperRunRecord,
  useNow,
  useReducedMotion,
} from "./hooks";
import { ModelTags, ROLE_ICONS, StateAnnouncer, StateLine, StopHelper } from "./parts";
import { useHelpersStore } from "./store";
import { elapsedMs, elapsedText, endReason, isActive, roleWord, usageText } from "./words";

const EASE = [0.2, 0, 0, 1] as const;

/** Opens and closes with a short fade and a 4 px move. With reduced motion, at once. */
export function Reveal(props: { open: boolean; children: React.ReactNode }) {
  const reduce = useReducedMotion();
  return (
    <AnimatePresence initial={false}>
      {props.open ? (
        <motion.div
          initial={reduce ? false : { opacity: 0, y: -4 }}
          animate={{ opacity: 1, y: 0 }}
          exit={reduce ? { opacity: 0, transition: { duration: 0 } } : { opacity: 0, y: -4 }}
          transition={{ duration: 0.18, ease: EASE }}
        >
          {props.children}
        </motion.div>
      ) : null}
    </AnimatePresence>
  );
}

/** The line under the header: the result, the reason it ended, or why it waits. */
function SecondLine(props: { item: HelperItem; reason: string | null; usage: string | null }) {
  const { item, reason, usage } = props;
  if (item.status === "completed") {
    return (
      <div className="flex flex-col gap-1 px-3 pb-2 pl-9" data-testid="helper-result">
        {item.resultPreview ? (
          <p className="line-clamp-2 text-small whitespace-pre-line text-fg [overflow-wrap:anywhere]">
            {item.resultPreview}
          </p>
        ) : null}
        {usage ? (
          <p className="text-caption text-muted tabular-nums">
            {t("helpers.block.usage", { usage })}
          </p>
        ) : null}
      </div>
    );
  }
  if (reason) {
    return (
      <p
        className="truncate px-3 pb-2 pl-9 text-small text-muted"
        title={reason}
        data-testid="helper-reason"
      >
        {reason}
      </p>
    );
  }
  if (item.status === "queued" && item.resultPreview) {
    return (
      <p className="px-3 pb-2 pl-9 text-small text-muted" data-testid="helper-wait">
        {item.resultPreview}
      </p>
    );
  }
  return null;
}

/**
 * One helper in the bot's chat (master plan 8.12). Closed, it is one line: the provider and
 * model with the model's tags, the role in words, the title, and the live state with the time
 * so far, with Stop while it works. Enter or a click opens it to the helper's work.
 */
export function HelperBlock({ item, context }: ItemRendererProps<"helper">) {
  const run = useHelperRunRecord(item.helperRunId);
  useEndedRunDetails(item, run);
  const model = useHelperModel(item, run);
  const open = useHelpersStore((s) => s.open[item.id] ?? false);
  const setOpen = useHelpersStore((s) => s.setOpen);
  const { connection } = useConnectionStatus();
  const active = isActive(item.status);
  // Offline, the state is the last one known, so the clock stops too.
  const now = useNow(active && connection === "open");
  const workId = useId();
  const RoleIcon = ROLE_ICONS[item.role];
  const time = item.status === "queued" ? null : elapsedText(elapsedMs(item, run, now));
  const reason = endReason(item.status, run);

  return (
    <section
      aria-label={t("helpers.block.regionLabel", { model: model.name, title: item.title })}
      data-testid="helper-block"
      data-status={item.status}
      data-helper-run={item.helperRunId}
      className="flex w-full max-w-(--reading-width) flex-col rounded-card bg-surface-1 text-body"
    >
      <div className="flex flex-wrap items-center gap-x-3 gap-y-1 py-1 pr-2 pl-1">
        <button
          type="button"
          aria-expanded={open}
          aria-controls={open ? workId : undefined}
          data-testid="helper-toggle"
          onClick={() => setOpen(item.id, !open)}
          className="flex min-h-8 min-w-0 flex-1 basis-64 items-center gap-2 rounded-control px-2 py-1 text-left hover:bg-surface-3 focus-visible:outline-2 focus-visible:outline-accent"
        >
          <ChevronRight
            className={cn("size-4 shrink-0 text-muted", open && "rotate-90")}
            strokeWidth={1.5}
            aria-hidden="true"
          />
          <RoleIcon className="size-4 shrink-0 text-muted" strokeWidth={1.5} aria-hidden="true" />
          <span className="flex min-w-0 flex-wrap items-center gap-x-2 gap-y-1">
            <span className="font-medium" data-testid="helper-model">
              {model.name}
            </span>
            <ModelTags tags={model.tags} />
            <span className="text-muted">{roleWord(item.role)}</span>
            <span className="min-w-0 truncate text-muted" data-testid="helper-title">
              {item.title}
            </span>
          </span>
          <span className="sr-only">
            , {open ? t("helpers.block.hideWork") : t("helpers.block.showWork")}
          </span>
        </button>
        <span className="flex items-center gap-2 pl-2">
          <StateLine status={item.status} time={time} offline={connection !== "open"} />
          {active ? <StopHelper runId={item.helperRunId} name={model.name} /> : null}
        </span>
      </div>
      <SecondLine item={item} reason={reason} usage={usageText(run?.usage)} />
      <StateAnnouncer status={item.status} name={model.name} />
      <Reveal open={open}>
        <div className="border-t border-border px-3 py-3">
          <HelperTranscript item={item} botId={context.botId} id={workId} />
        </div>
      </Reveal>
    </section>
  );
}
