import type { HelperRole, ModelInfo, RunStatus } from "@kivobot/contracts";
import { Button, cn, StatusDot } from "@kivobot/ui";
import { Hammer, type LucideIcon, Microscope, SearchCheck, Square } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { call } from "../../client/rpc";
import { t } from "../../copy/en";
import { useConnectionStatus } from "../../hooks";
import { ModelTag } from "../connections";
import { stateTone, stateWord } from "./words";

// Pieces the helper block and the verdict block share.

export const ROLE_ICONS: Record<HelperRole, LucideIcon> = {
  do: Hammer,
  review: SearchCheck,
  research: Microscope,
};

/** The model's tags, the way the model picker shows them. */
export function ModelTags(props: { tags: ModelInfo["tags"] }) {
  if (props.tags.length === 0) return null;
  return (
    <span className="inline-flex flex-wrap gap-1">
      {props.tags.map((tag) => (
        <ModelTag key={tag} tag={tag} />
      ))}
    </span>
  );
}

/**
 * The live state in words with a mark, such as "Working, 12 s". A change of state fades the
 * words in once, unless the user asked for less motion. The first render does not.
 */
export function StateLine(props: { status: RunStatus; time: string | null; offline: boolean }) {
  const first = useRef(props.status);
  const changed = first.current !== props.status;
  const word = stateWord(props.status);
  const label = props.time ? t("helpers.stateWithTime", { state: word, time: props.time }) : word;
  return (
    <span
      key={props.status}
      data-testid="helper-state"
      data-status={props.status}
      className={cn(
        "inline-flex shrink-0 items-center tabular-nums",
        changed && "motion-safe:animate-[kv-fade_var(--duration-panel)_var(--ease)]",
      )}
    >
      <StatusDot tone={stateTone(props.status)} label={label} />
      {props.offline ? (
        <span className="ml-1.5 text-small text-muted" data-testid="helper-last-known">
          <span className="sr-only">, </span>
          {t("helpers.block.lastKnown")}
        </span>
      ) : null}
    </span>
  );
}

/** Says a change of state politely. Silent on the first render, so a scroll says nothing. */
export function StateAnnouncer(props: { status: RunStatus; name: string }) {
  const previous = useRef(props.status);
  const [text, setText] = useState("");
  useEffect(() => {
    if (previous.current === props.status) return;
    previous.current = props.status;
    setText(t("helpers.announce", { model: props.name, state: stateWord(props.status) }));
  }, [props.status, props.name]);
  return (
    <span className="sr-only" aria-live="polite" aria-atomic="true">
      {text}
    </span>
  );
}

/** Stop for one helper. The bot and its other helpers go on. */
export function StopHelper(props: { runId: string; name: string }) {
  const { connection } = useConnectionStatus();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const offline = connection !== "open";
  return (
    <span className="inline-flex flex-wrap items-center gap-2">
      <Button
        data-testid="helper-stop"
        aria-label={t("helpers.block.stopLabel", { model: props.name })}
        icon={<Square className="size-3.5" strokeWidth={1.5} aria-hidden="true" />}
        busy={busy}
        disabled={offline}
        disabledReason={t("helpers.block.stopOffline")}
        onClick={async () => {
          setBusy(true);
          setError(null);
          try {
            await call("runs.stop", { id: props.runId });
          } catch (e) {
            setError(
              t("helpers.block.couldNotStop", {
                reason: e instanceof Error ? e.message : String(e),
              }),
            );
          } finally {
            setBusy(false);
          }
        }}
      >
        {busy ? t("helpers.block.stopping") : t("helpers.block.stop")}
      </Button>
      {error ? (
        <span role="alert" className="text-small text-danger">
          {error}
        </span>
      ) : null}
    </span>
  );
}
