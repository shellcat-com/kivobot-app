import { type Bot, LIMITS, type MemoryScope } from "@kivobot/contracts";
import { Button, Skeleton, Textarea } from "@kivobot/ui";
import { Check, Pencil, RefreshCw, TriangleAlert } from "lucide-react";
import { useEffect, useId, useState } from "react";
import { t } from "../../../copy/en";
import { whenLabel } from "../../chat/logic/format";
import { Markdown } from "../../chat/markdown/Markdown";
import { type MemoryFile, useOnline, usePanelMemory } from "../data/hooks";
import { changedElsewhere, codeWords, memoryTemplate, reasonOf } from "../logic/words";
import { DiscardDialog, InlineError, ReadOnlyNote } from "../parts";
import { type Draft, draftKey, SHARED, usePanel } from "../store";

const PROMPT_CAP = 8_000;

const whenWords = (word: string, vars: Record<string, string | number>) =>
  t(`chat.when.${word}` as never, vars);

/** The Memory tab (J13): the bot's MEMORY.md and the shared USER.md. */
export function MemoryTab(props: { bot: Bot }) {
  const online = useOnline();
  return (
    <div className="flex flex-col gap-6" data-testid="memory-tab">
      {online ? null : <ReadOnlyNote />}
      <MemoryFileCard scope="bot" bot={props.bot} online={online} />
      <MemoryFileCard scope="user" bot={props.bot} online={online} />
    </div>
  );
}

function MemoryFileCard(props: { scope: MemoryScope; bot: Bot; online: boolean }) {
  // Retry mounts the loader again, which asks the daemon again.
  const [attempt, setAttempt] = useState(0);
  return (
    <MemoryLoader
      key={attempt}
      scope={props.scope}
      bot={props.bot}
      online={props.online}
      onRetry={() => setAttempt((n) => n + 1)}
    />
  );
}

function MemoryLoader(props: {
  scope: MemoryScope;
  bot: Bot;
  online: boolean;
  onRetry: () => void;
}) {
  const { file, error, save } = usePanelMemory(props.scope, props.bot.id);
  // The shared file has one draft, whichever bot's panel it was typed in.
  const key = draftKey(props.scope === "bot" ? props.bot.id : SHARED, `memory.${props.scope}`);
  const draft = usePanel((s) => s.drafts[key]) ?? null;
  const setDraft = usePanel((s) => s.setDraft);
  const load: MemoryLoad = file
    ? { state: "ready", file }
    : error
      ? { state: "error", reason: codeWords(error) }
      : { state: "loading" };
  return (
    <MemoryFileView
      scope={props.scope}
      botName={props.bot.name}
      load={load}
      online={props.online}
      draft={draft}
      onDraft={(next) => setDraft(key, next)}
      onSave={save}
      onRetry={props.onRetry}
    />
  );
}

export type MemoryLoad =
  | { state: "loading" }
  | { state: "error"; reason: string }
  | { state: "ready"; file: MemoryFile };

/**
 * One memory file: rendered Markdown to read, and plain text to edit with Save. The editor
 * is open while there is a draft. The draft comes from the panel store, so it is still
 * there after a tab change, a closed panel, or a bot switch. When the file changes elsewhere
 * during an edit (a `memory.updated` event reloads it), a notice says so and offers the new
 * version.
 */
export function MemoryFileView(props: {
  scope: MemoryScope;
  botName: string;
  load: MemoryLoad;
  online: boolean;
  /** The open edit: the text, and the saved text it began from. Null while reading. */
  draft: Draft | null;
  onDraft: (draft: Draft | null) => void;
  onSave: (content: string) => Promise<unknown>;
  onRetry: () => void;
  now?: Date;
}) {
  const { load, draft, onDraft } = props;
  const headingId = useId();
  const fieldId = useId();
  const current = load.state === "ready" ? load.file.content : null;
  const editing = draft !== null;
  const text = draft?.value ?? "";
  const [asking, setAsking] = useState(false);
  const [saving, setSaving] = useState<string | null>(null);
  const [save, setSave] = useState<
    { state: "idle" | "saving" | "saved" } | { state: "error"; reason: string }
  >({
    state: "idle",
  });

  useEffect(() => {
    if (save.state !== "saved") return;
    const timer = setTimeout(() => setSave({ state: "idle" }), 4000);
    return () => clearTimeout(timer);
  }, [save]);

  const title =
    props.scope === "bot"
      ? t("panels.memory.bot", { name: props.botName })
      : t("panels.memory.user");
  const help =
    props.scope === "bot"
      ? t("panels.memory.botHelp", { name: props.botName })
      : t("panels.memory.userHelp");
  const conflict = changedElsewhere({ editing, base: draft?.base ?? null, current, saving });
  const tooLong = text.length > LIMITS.memoryContent;
  /** What the editor shows when an edit begins from `base`. */
  const startText = (base: string) => (base.trim() ? base : memoryTemplate(props.scope));
  const changed = draft !== null && draft.value !== startText(draft.base);

  const startEdit = () => {
    setSaving(null);
    setSave({ state: "idle" });
    onDraft({ value: startText(current ?? ""), base: current ?? "" });
  };
  const discard = () => {
    setAsking(false);
    setSave({ state: "idle" });
    onDraft(null);
  };
  /** Esc and Cancel: ask first when the text changed. */
  const cancel = () => {
    if (save.state === "saving") return;
    if (changed) setAsking(true);
    else discard();
  };
  // The button and mod+Enter save through here, so they share the same guards.
  const commit = async () => {
    if (!props.online || tooLong || save.state === "saving") return;
    setSaving(text);
    setSave({ state: "saving" });
    try {
      await props.onSave(text);
      onDraft(null);
      setSave({ state: "saved" });
    } catch (e) {
      setSaving(null);
      setSave({ state: "error", reason: reasonOf(e) });
    }
  };

  return (
    <section
      aria-labelledby={headingId}
      className="flex flex-col gap-2"
      data-testid={`memory-${props.scope}`}
    >
      <div className="flex items-start gap-2">
        <div className="flex min-w-0 flex-1 flex-col">
          <h3 id={headingId} className="text-body font-semibold">
            {title}
          </h3>
          <p className="text-small text-muted">{help}</p>
        </div>
        {load.state === "ready" && !editing ? (
          <Button
            variant="secondary"
            icon={<Pencil className="size-4" strokeWidth={1.5} aria-hidden="true" />}
            disabled={!props.online}
            disabledReason={t("panels.offlineShort")}
            onClick={startEdit}
            aria-label={t("panels.memory.editLabel", { file: title })}
            data-testid={`memory-${props.scope}-edit`}
          >
            {t("panels.edit")}
          </Button>
        ) : null}
      </div>

      {load.state === "loading" ? (
        <div
          className="flex flex-col gap-2"
          aria-busy="true"
          data-testid={`memory-${props.scope}-loading`}
        >
          <span className="sr-only" role="status">
            {t("panels.memory.loading")}
          </span>
          <Skeleton className="h-5 w-1/3" />
          <Skeleton className="h-16" />
          <Skeleton className="h-5 w-1/4" />
        </div>
      ) : load.state === "error" ? (
        <InlineError
          text={t("panels.couldNotLoad", { reason: load.reason })}
          onRetry={props.onRetry}
          testId={`memory-${props.scope}-error`}
        />
      ) : editing ? (
        <div className="flex flex-col gap-2" data-testid={`memory-${props.scope}-editor`}>
          {conflict ? (
            <div
              role="alert"
              className="flex flex-col gap-2 rounded-card bg-surface-2 px-3 py-2 text-small"
              data-testid={`memory-${props.scope}-conflict`}
            >
              <p className="flex gap-2">
                <TriangleAlert
                  className="mt-0.5 size-4 shrink-0 text-warning"
                  strokeWidth={1.5}
                  aria-hidden="true"
                />
                {t("panels.memory.changedElsewhere")}
              </p>
              <div>
                <Button
                  variant="secondary"
                  icon={<RefreshCw className="size-4" strokeWidth={1.5} aria-hidden="true" />}
                  onClick={() => onDraft({ value: current ?? "", base: current ?? "" })}
                >
                  {t("panels.memory.showTheirs")}
                </Button>
              </div>
            </div>
          ) : null}
          <label htmlFor={fieldId} className="sr-only">
            {t("panels.memory.editLabel", { file: title })}
          </label>
          <Textarea
            id={fieldId}
            value={text}
            rows={14}
            className="font-code text-code"
            spellCheck={false}
            invalid={tooLong}
            onChange={(e) => onDraft({ value: e.target.value, base: draft?.base ?? "" })}
            onKeyDown={(e) => {
              if (e.key === "Escape") {
                e.preventDefault();
                cancel();
              } else if (e.key === "Enter" && (e.metaKey || e.ctrlKey)) {
                e.preventDefault();
                void commit();
              }
            }}
            data-testid={`memory-${props.scope}-text`}
          />
          <p className="flex flex-wrap gap-x-2 text-caption text-muted">
            <span className="tabular-nums">
              {t("panels.memory.size", { n: text.length.toLocaleString() })}
            </span>
            {text.length > PROMPT_CAP ? (
              <span className="text-warning">{t("panels.memory.capNote")}</span>
            ) : null}
            <span>{t("panels.memory.noSecrets")}</span>
          </p>
          {save.state === "error" ? (
            <InlineError
              text={t("panels.couldNotSave", { reason: save.reason })}
              onRetry={() => void commit()}
              testId={`memory-${props.scope}-save-error`}
            />
          ) : null}
          <div className="flex justify-end gap-2">
            <Button variant="text" onClick={cancel} disabled={save.state === "saving"}>
              {t("panels.cancel")}
            </Button>
            <Button
              variant="primary"
              busy={save.state === "saving"}
              disabled={!props.online || tooLong}
              disabledReason={
                props.online
                  ? t("panels.details.tooLong", { max: LIMITS.memoryContent })
                  : t("panels.offlineShort")
              }
              onClick={() => void commit()}
              data-testid={`memory-${props.scope}-save`}
            >
              {t("panels.save")}
            </Button>
          </div>
          <DiscardDialog open={asking} onKeep={() => setAsking(false)} onDiscard={discard} />
        </div>
      ) : (
        <MemoryReader
          file={load.file}
          scope={props.scope}
          now={props.now}
          saved={save.state === "saved"}
        />
      )}
    </section>
  );
}

function MemoryReader(props: {
  file: MemoryFile;
  scope: MemoryScope;
  now: Date | undefined;
  saved: boolean;
}) {
  const { file } = props;
  const empty = file.content.trim().length === 0;
  return (
    <div className="flex flex-col gap-2">
      <div
        className="rounded-card bg-surface-2 px-3 py-2 text-small"
        data-testid={`memory-${props.scope}-view`}
        data-empty={empty}
      >
        {empty ? (
          <div className="flex flex-col gap-2 text-muted">
            <p>{t("panels.memory.empty")}</p>
            <Markdown text={memoryTemplate(props.scope)} />
          </div>
        ) : (
          <Markdown text={file.content} />
        )}
      </div>
      <p className="flex flex-wrap items-center gap-x-2 text-caption text-muted">
        <code className="truncate font-code">{file.path}</code>
        <span role="status">
          {props.saved ? (
            <span className="inline-flex items-center gap-1">
              <Check className="size-3.5 text-success" strokeWidth={1.5} aria-hidden="true" />
              {t("panels.saved")}
            </span>
          ) : file.updatedAt ? (
            t("panels.memory.savedAt", {
              when: whenLabel(file.updatedAt, props.now ?? new Date(), whenWords),
            })
          ) : (
            t("panels.memory.neverSaved")
          )}
        </span>
      </p>
    </div>
  );
}
