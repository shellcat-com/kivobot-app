import { Button, cn, Dialog, Input, Skeleton, Textarea } from "@kivobot/ui";
import { Check, CircleAlert, WifiOff } from "lucide-react";
import { type KeyboardEvent, type ReactNode, useEffect, useId, useState } from "react";
import { t } from "../../copy/en";
import { reasonOf } from "./logic/words";
import { usePanel } from "./store";

// Small pieces the four tabs share: a section, a save state line, inline errors, the
// read-only note, skeletons, the question before a draft is thrown away, and a text field
// that saves on demand.

/** Asks before unsaved text is thrown away. Esc and the close button keep the text. */
export function DiscardDialog(props: { open: boolean; onKeep: () => void; onDiscard: () => void }) {
  return (
    <Dialog
      open={props.open}
      onOpenChange={(open) => {
        if (!open) props.onKeep();
      }}
      title={t("panels.discard.title")}
      description={t("panels.discard.body")}
      closeLabel={t("panels.discard.keep")}
      footer={
        <>
          <Button variant="secondary" onClick={props.onKeep}>
            {t("panels.discard.keep")}
          </Button>
          <Button variant="danger" onClick={props.onDiscard} data-testid="discard-confirm">
            {t("panels.discard.confirm")}
          </Button>
        </>
      }
    />
  );
}

export function Section(props: {
  title: string;
  help?: ReactNode;
  children: ReactNode;
  id?: string;
  className?: string;
  testId?: string;
}) {
  const headingId = useId();
  return (
    <section
      aria-labelledby={headingId}
      id={props.id}
      data-testid={props.testId}
      className={cn("flex flex-col gap-2", props.className)}
    >
      <h3 id={headingId} className="text-caption font-medium text-muted">
        {props.title}
      </h3>
      {props.help ? <p className="text-small text-muted">{props.help}</p> : null}
      {props.children}
    </section>
  );
}

/** The panel cannot change anything while the daemon is unreachable (master plan 5.2). */
export function ReadOnlyNote() {
  return (
    <p
      role="status"
      data-testid="panel-read-only"
      className="flex items-start gap-2 rounded-card bg-surface-2 px-3 py-2 text-small text-muted"
    >
      <WifiOff className="mt-0.5 size-4 shrink-0" strokeWidth={1.5} aria-hidden="true" />
      {t("panels.offline")}
    </p>
  );
}

/** An error beside the thing that failed, with the next step. */
export function InlineError(props: { text: string; onRetry?: () => void; testId?: string }) {
  return (
    <div
      role="alert"
      data-testid={props.testId ?? "panel-error"}
      className="flex flex-wrap items-center gap-2 text-small text-danger"
    >
      <CircleAlert className="size-4 shrink-0" strokeWidth={1.5} aria-hidden="true" />
      <span className="min-w-0 flex-1">{props.text}</span>
      {props.onRetry ? (
        <Button variant="secondary" onClick={props.onRetry}>
          {t("panels.retry")}
        </Button>
      ) : null}
    </div>
  );
}

/** Rows of grey bars in the shape of a list, with words for screen readers. */
export function ListSkeleton(props: { label: string; rows?: number; testId?: string }) {
  return (
    <div
      className="flex flex-col gap-2"
      data-testid={props.testId ?? "panel-loading"}
      aria-busy="true"
    >
      <span className="sr-only" role="status">
        {props.label}
      </span>
      {Array.from({ length: props.rows ?? 3 }, (_, i) => (
        // biome-ignore lint/suspicious/noArrayIndexKey: placeholders have no identity.
        <Skeleton key={i} className="h-12 rounded-card" />
      ))}
    </div>
  );
}

export type SaveState =
  | { state: "idle" }
  | { state: "saving" }
  | { state: "saved" }
  | { state: "error"; reason: string };

/** "Saving", "Saved", or the error, announced politely. */
export function SaveLine(props: { save: SaveState; onRetry?: () => void }) {
  const { save } = props;
  if (save.state === "error") {
    return (
      <InlineError
        text={t("panels.couldNotSave", { reason: save.reason })}
        onRetry={props.onRetry}
      />
    );
  }
  return (
    <p role="status" className="min-h-5 text-caption text-muted" data-testid="save-line">
      {save.state === "saving" ? (
        t("panels.saving")
      ) : save.state === "saved" ? (
        <span className="inline-flex items-center gap-1">
          <Check className="size-3.5 text-success" strokeWidth={1.5} aria-hidden="true" />
          {t("panels.saved")}
        </span>
      ) : null}
    </p>
  );
}

/** Runs a save and keeps its state for the save line. "Saved" fades after a few seconds. */
export function useSave(): {
  save: SaveState;
  run: (work: () => Promise<unknown>) => Promise<boolean>;
  retry: (() => void) | undefined;
} {
  const [save, setSave] = useState<SaveState>({ state: "idle" });
  const [last, setLast] = useState<(() => Promise<unknown>) | null>(null);
  useEffect(() => {
    if (save.state !== "saved") return;
    const timer = setTimeout(() => setSave({ state: "idle" }), 4000);
    return () => clearTimeout(timer);
  }, [save]);
  const run = async (work: () => Promise<unknown>) => {
    setLast(() => work);
    setSave({ state: "saving" });
    try {
      await work();
      setSave({ state: "saved" });
      return true;
    } catch (e) {
      setSave({ state: "error", reason: reasonOf(e) });
      return false;
    }
  };
  return { save, run, retry: last ? () => void run(last) : undefined };
}

/**
 * A text the user edits and saves. Save shows once the text changed. The unsaved text lives
 * in the panel store under `draftKey`, so it is still there after a tab change, a closed
 * panel, or a bot switch. Esc and Cancel ask before they put the saved text back (and Esc
 * does not close the panel). A single-line field also saves on Enter.
 */
export function TextField(props: {
  label: string;
  value: string;
  draftKey: string;
  onSave: (value: string) => Promise<unknown>;
  check?: (value: string) => string | null;
  multiline?: boolean;
  rows?: number;
  max?: number;
  placeholder?: string;
  help?: ReactNode;
  disabled?: boolean;
  code?: boolean;
  testId?: string;
}) {
  const id = useId();
  const { draftKey } = props;
  const stored = usePanel((s) => s.drafts[draftKey]);
  const setStored = usePanel((s) => s.setDraft);
  const [asking, setAsking] = useState(false);
  const { save, run, retry } = useSave();
  // A change from elsewhere shows at once while the user has not typed.
  const draft = stored?.value ?? props.value;
  const dirty = draft !== props.value;
  const problem = props.check?.(draft) ?? null;
  const counter = props.max
    ? t("panels.details.counter", { n: draft.length, max: props.max })
    : null;

  // A draft that equals the saved text is no draft.
  useEffect(() => {
    if (stored && stored.value === props.value) setStored(draftKey, null);
  }, [stored, props.value, draftKey, setStored]);

  const setDraft = (value: string) =>
    setStored(
      draftKey,
      value === props.value ? null : { value, base: stored?.base ?? props.value },
    );
  const discard = () => {
    setStored(draftKey, null);
    setAsking(false);
  };
  // The button and the keys save through here, so they share the same guards.
  const commit = () => {
    if (!dirty || problem || props.disabled || save.state === "saving") return;
    void run(() => props.onSave(draft)).then((ok) => {
      if (ok) setStored(draftKey, null);
    });
  };
  const onKeyDown = (event: KeyboardEvent<HTMLInputElement | HTMLTextAreaElement>) => {
    if (event.key === "Escape" && dirty) {
      event.preventDefault();
      setAsking(true);
    } else if (event.key === "Enter" && !props.multiline) {
      event.preventDefault();
      commit();
    } else if (event.key === "Enter" && (event.metaKey || event.ctrlKey)) {
      event.preventDefault();
      commit();
    }
  };
  const field = {
    id,
    value: draft,
    disabled: props.disabled,
    placeholder: props.placeholder,
    invalid: problem !== null,
    "aria-describedby": `${id}-help`,
    onChange: (e: { target: { value: string } }) => setDraft(e.target.value),
    onKeyDown,
    "data-testid": props.testId,
  };
  return (
    <div className="flex flex-col gap-1.5">
      <label htmlFor={id} className="text-caption font-medium text-muted">
        {props.label}
      </label>
      {props.multiline ? (
        <Textarea
          {...field}
          rows={props.rows ?? 4}
          className={props.code ? "font-code text-code" : undefined}
        />
      ) : (
        <Input {...field} className={props.code ? "font-code text-code" : undefined} />
      )}
      <div id={`${id}-help`} className="flex flex-col gap-1">
        {props.help ? <p className="text-small text-muted">{props.help}</p> : null}
        {problem && dirty ? <p className="text-small text-danger">{problem}</p> : null}
      </div>
      <div className="flex items-center gap-2">
        <div className="min-w-0 flex-1">
          <SaveLine save={save} onRetry={retry} />
        </div>
        {counter && props.multiline ? (
          <span className="text-caption text-faint tabular-nums">{counter}</span>
        ) : null}
        {dirty ? (
          <>
            <Button variant="text" onClick={() => setAsking(true)}>
              {t("panels.cancel")}
            </Button>
            <Button
              variant="primary"
              onClick={commit}
              busy={save.state === "saving"}
              disabled={problem !== null || props.disabled}
              disabledReason={problem ?? t("panels.offlineShort")}
              data-testid={props.testId ? `${props.testId}-save` : undefined}
            >
              {t("panels.save")}
            </Button>
          </>
        ) : null}
      </div>
      <DiscardDialog open={asking} onKeep={() => setAsking(false)} onDiscard={discard} />
    </div>
  );
}
