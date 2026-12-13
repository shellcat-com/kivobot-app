import { type Bot, type HandoffInclude, LIMITS } from "@kivobot/contracts";
import { BotAvatar, Button, cn, Dialog, Input, Select, Skeleton, Textarea } from "@kivobot/ui";
import { ArrowLeft, Plus, Search } from "lucide-react";
import { type KeyboardEvent, useEffect, useId, useMemo, useRef, useState } from "react";
import { call } from "../../client/rpc";
import { t } from "../../copy/en";
import { useBot, useBots, useChat, useConnectionStatus, useConnections } from "../../hooks";
import { unusedAvatar } from "../bots/avatar";
import { providerName } from "../connections/status";
import { SHEET_CLASS, SHEET_FOOTER_CLASS } from "../menus/sheet";
import { useWidthClass } from "../shell/layout";
import { stateWords } from "../shell/roster";
import { shell } from "../shell/store";
import { handOffTargets, handoffPart, previewOf } from "./preview";
import { oneAtATime, useHandOff } from "./store";

const INCLUDES: readonly HandoffInclude[] = ["last_answer", "last_task", "all"];
const NEW_BOT = "__new_bot__";

/** The dialog, mounted once (in the menus host). It opens for whatever `useHandOff` names. */
export function HandOffDialogHost() {
  const fromBotId = useHandOff((s) => s.fromBotId);
  const openCount = useHandOff((s) => s.openCount);
  const initialNote = useHandOff((s) => s.initialNote);
  const close = useHandOff((s) => s.close);
  const from = useBot(fromBotId);
  if (!from) return null;
  return <HandOffDialog key={openCount} from={from} initialNote={initialNote} onClose={close} />;
}

/**
 * Hand off (master plan 4.18 and 8.10): a search box, the bots most recent first, "New bot…"
 * at the end, one note, what to include, a short preview, and Hand off. Enter confirms. A
 * failed hand-off keeps the note and offers Retry.
 */
export function HandOffDialog(props: { from: Bot; initialNote: string; onClose: () => void }) {
  const { from } = props;
  const { bots } = useBots();
  const { ready, connection } = useConnectionStatus();
  const narrow = useWidthClass() === "narrow";
  const [query, setQuery] = useState("");
  const [targetId, setTargetId] = useState<string | null>(null);
  const [note, setNote] = useState(props.initialNote);
  const [include, setInclude] = useState<HandoffInclude>("last_answer");
  const [newBot, setNewBot] = useState(false);
  const [busy, setBusy] = useState(false);
  const [oneSend] = useState(oneAtATime);
  const [error, setError] = useState<string | null>(null);
  const offline = connection !== "open";
  const targets = useMemo(() => handOffTargets(bots, from.id, query), [bots, from.id, query]);
  const onlyOne = bots.filter((b) => b.id !== from.id).length === 0;
  const options = [...targets.map((b) => b.id), NEW_BOT];
  const [active, setActive] = useState<string | null>(null);
  const listId = useId();
  const noteId = useId();
  const searchRef = useRef<HTMLInputElement>(null);
  const target = targetId ? (bots.find((b) => b.id === targetId) ?? null) : null;

  // The highlighted row follows the search: the first match.
  useEffect(() => {
    setActive((current) =>
      current !== null && [...targets.map((b) => b.id), NEW_BOT].includes(current)
        ? current
        : (targets[0]?.id ?? NEW_BOT),
    );
  }, [targets]);

  const choose = (id: string) => {
    if (id === NEW_BOT) {
      setNewBot(true);
      setTargetId(null);
      return;
    }
    setTargetId(id);
    setActive(id);
  };

  // One hand-off at a time. `busy` is state and lags a key press, so a second Enter before the
  // call returns is stopped here, not by the button.
  const submit = async (input: { toBotId?: string; newBot?: NewBotFields }) => {
    if (offline) return;
    await oneSend(async () => {
      setBusy(true);
      setError(null);
      const text = note.trim();
      try {
        await call("chat.handOff", {
          fromBotId: from.id,
          include,
          ...(text ? { note: text } : {}),
          ...(input.toBotId ? { toBotId: input.toBotId } : {}),
          ...(input.newBot ? { newBot: input.newBot } : {}),
        });
        const name = input.newBot?.name ?? bots.find((b) => b.id === input.toBotId)?.name ?? "";
        props.onClose();
        shell().notify(t("handoff.dialog.done", { name }));
      } catch (e) {
        setError(
          t("handoff.dialog.couldNot", { reason: e instanceof Error ? e.message : String(e) }),
        );
      } finally {
        setBusy(false);
      }
    });
  };

  const confirm = () => {
    if (target && !busy) void submit({ toBotId: target.id });
  };

  const onSearchKey = (event: KeyboardEvent<HTMLInputElement>) => {
    const index = active ? options.indexOf(active) : -1;
    if (event.key === "ArrowDown" || event.key === "ArrowUp") {
      event.preventDefault();
      const step = event.key === "ArrowDown" ? 1 : -1;
      const next = options[(index + step + options.length) % options.length];
      if (next) setActive(next);
      return;
    }
    if (event.key === "Enter" && !event.nativeEvent.isComposing) {
      event.preventDefault();
      if (active === NEW_BOT) {
        choose(NEW_BOT);
      } else if (active && active === targetId) {
        confirm();
      } else if (active) {
        choose(active);
      }
    }
  };

  const title = t("handoff.dialog.title", { name: from.name });
  const close = (open: boolean) => {
    if (!open) props.onClose();
  };
  const className = cn(
    narrow ? SHEET_CLASS : "w-[min(calc(var(--space-12)*12),calc(100vw-var(--space-8)))]!",
  );

  const footer = (
    <Footer
      busy={busy}
      error={error}
      offline={offline}
      disabled={target === null}
      disabledReason={offline ? t("handoff.dialog.offline") : t("handoff.dialog.pick")}
      sticky={narrow}
      onSubmit={confirm}
    />
  );

  if (newBot) {
    return (
      <Dialog
        open
        onOpenChange={close}
        title={t("handoff.dialog.newBotTitle")}
        closeLabel={t("menus.close")}
        className={className}
      >
        <NewBotForm
          from={from}
          busy={busy}
          error={error}
          offline={offline}
          narrow={narrow}
          note={note}
          onNote={setNote}
          include={include}
          onInclude={setInclude}
          onBack={() => {
            setNewBot(false);
            setError(null);
          }}
          onSubmit={(fields) => void submit({ newBot: fields })}
        />
      </Dialog>
    );
  }

  return (
    <Dialog
      open
      onOpenChange={close}
      title={title}
      description={t("handoff.dialog.description")}
      closeLabel={t("menus.close")}
      className={className}
      // In a sheet the footer sits inside the scrolling content, where it can stay in view.
      footer={narrow ? undefined : footer}
    >
      <div className="flex flex-col gap-4" data-testid="handoff-dialog">
        <div className="relative">
          <Search
            className="pointer-events-none absolute top-1/2 left-2.5 size-4 -translate-y-1/2 text-faint"
            strokeWidth={1.5}
            aria-hidden="true"
          />
          <Input
            ref={searchRef}
            type="search"
            role="combobox"
            aria-expanded="true"
            aria-controls={listId}
            aria-activedescendant={active ? `${listId}-${active}` : undefined}
            aria-label={t("handoff.dialog.search")}
            placeholder={t("handoff.dialog.search")}
            data-testid="handoff-search"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            onKeyDown={onSearchKey}
            className="pl-8"
            autoFocus
          />
        </div>
        <div
          id={listId}
          role="listbox"
          aria-label={t("handoff.dialog.list")}
          className="flex max-h-[min(calc(var(--space-12)*5),40dvh)] flex-col gap-0.5 overflow-y-auto [scrollbar-gutter:stable]"
          data-testid="handoff-list"
        >
          {!ready ? (
            [0, 1, 2].map((i) => (
              <div key={i} aria-hidden="true" className="flex items-center gap-3 px-2 py-1.5">
                <Skeleton className="size-(--avatar-sm) rounded-full" />
                <Skeleton className="h-3 w-1/2" />
              </div>
            ))
          ) : (
            <>
              {targets.map((bot) => (
                <TargetRow
                  key={bot.id}
                  id={`${listId}-${bot.id}`}
                  bot={bot}
                  selected={bot.id === targetId}
                  active={bot.id === active}
                  onPick={() => choose(bot.id)}
                  onConfirm={() => void submit({ toBotId: bot.id })}
                />
              ))}
              {onlyOne ? (
                <p className="px-2 py-2 text-small text-muted">
                  {t("handoff.dialog.noOtherBots", { name: from.name })}
                </p>
              ) : targets.length === 0 ? (
                <p className="px-2 py-2 text-small text-muted">{t("handoff.dialog.noMatch")}</p>
              ) : null}
              <div
                id={`${listId}-${NEW_BOT}`}
                role="option"
                tabIndex={-1}
                aria-selected={false}
                data-testid="handoff-new-bot"
                onClick={() => choose(NEW_BOT)}
                onKeyDown={() => {}}
                className={cn(
                  "flex min-h-(--control-height-lg) cursor-pointer items-center gap-3 rounded-control px-2 text-body",
                  active === NEW_BOT ? "bg-surface-3" : "hover:bg-surface-2",
                )}
              >
                <span className="flex size-(--avatar-sm) items-center justify-center rounded-full bg-surface-3">
                  <Plus className="size-4 text-muted" strokeWidth={1.5} aria-hidden="true" />
                </span>
                <span className="flex min-w-0 flex-col">
                  <span className="font-medium">{t("handoff.dialog.newBot")}</span>
                  <span className="truncate text-small text-muted">
                    {t("handoff.dialog.newBotHint")}
                  </span>
                </span>
              </div>
            </>
          )}
        </div>
        <NoteAndInclude
          id={noteId}
          from={from}
          targetName={target?.name ?? null}
          note={note}
          onNote={setNote}
          include={include}
          onInclude={setInclude}
          onEnter={confirm}
        />
        {narrow ? footer : null}
      </div>
    </Dialog>
  );
}

export function TargetRow(props: {
  id: string;
  bot: Bot;
  selected: boolean;
  active: boolean;
  onPick: () => void;
  onConfirm: () => void;
}) {
  const { bot } = props;
  return (
    <div
      id={props.id}
      role="option"
      tabIndex={-1}
      aria-selected={props.selected}
      data-testid="handoff-target"
      data-bot-id={bot.id}
      onClick={props.onPick}
      onDoubleClick={props.onConfirm}
      onKeyDown={() => {}}
      className={cn(
        "flex min-h-(--control-height-lg) cursor-pointer items-center gap-3 rounded-control px-2 py-1 [--avatar-ring:var(--surface-1)]",
        props.selected
          ? "bg-surface-3 outline-2 -outline-offset-2 outline-accent"
          : props.active
            ? "bg-surface-2"
            : "hover:bg-surface-2",
      )}
    >
      <BotAvatar
        shape={bot.avatar.shape}
        color={bot.avatar.color}
        state={bot.status.state}
        size={32}
        animate={false}
      />
      <span className="flex min-w-0 flex-1 flex-col">
        <span className="truncate text-body font-medium">{bot.name}</span>
        {bot.job ? <span className="truncate text-small text-muted">{bot.job}</span> : null}
      </span>
      <span className="shrink-0 text-caption text-muted">{stateWords(bot)}</span>
    </div>
  );
}

export function NoteAndInclude(props: {
  id: string;
  from: Bot;
  targetName: string | null;
  note: string;
  onNote: (note: string) => void;
  include: HandoffInclude;
  onInclude: (include: HandoffInclude) => void;
  onEnter: () => void;
}) {
  const includeName = useId();
  const previewTitle = props.targetName
    ? t("handoff.dialog.preview", { name: props.targetName })
    : t("handoff.dialog.previewNoTarget");
  return (
    <>
      <div className="flex flex-col gap-1">
        <label htmlFor={props.id} className="text-caption font-medium text-muted">
          {t("handoff.dialog.note")}
        </label>
        <Textarea
          id={props.id}
          data-testid="handoff-note"
          rows={3}
          maxLength={LIMITS.note}
          value={props.note}
          placeholder={t("handoff.dialog.notePlaceholder", {
            name: props.targetName ?? t("handoff.dialog.anyBot"),
          })}
          onChange={(e) => props.onNote(e.target.value)}
          onKeyDown={(e) => {
            if (e.key !== "Enter" || e.shiftKey || e.nativeEvent.isComposing) return;
            e.preventDefault();
            props.onEnter();
          }}
        />
      </div>
      <fieldset className="flex flex-col gap-1">
        <legend className="mb-1 text-caption font-medium text-muted">
          {t("handoff.dialog.include")}
        </legend>
        <div className="flex flex-wrap gap-1 rounded-control bg-surface-2 p-1">
          {INCLUDES.map((value) => {
            const on = value === props.include;
            return (
              <label
                key={value}
                data-testid={`handoff-include-${value}`}
                className={cn(
                  "flex min-h-(--control-height) flex-1 cursor-pointer items-center justify-center rounded-control px-3 text-small font-medium whitespace-nowrap has-[:focus-visible]:outline-2 has-[:focus-visible]:outline-accent",
                  on ? "bg-surface-3 text-fg" : "text-muted hover:text-fg",
                )}
              >
                <input
                  type="radio"
                  name={includeName}
                  value={value}
                  checked={on}
                  onChange={() => props.onInclude(value)}
                  className="sr-only"
                />
                {t(`handoff.dialog.includeOptions.${value}`)}
              </label>
            );
          })}
        </div>
      </fieldset>
      <PreviewBox from={props.from} include={props.include} title={previewTitle} />
    </>
  );
}

function PreviewBox(props: { from: Bot; include: HandoffInclude; title: string }) {
  const chat = useChat(props.from.id);
  const part = useMemo(
    () => handoffPart(chat.items, props.from, props.include),
    [chat.items, props.from, props.include],
  );
  const preview = previewOf(part);
  return (
    <section aria-label={props.title} data-testid="handoff-preview" className="flex flex-col gap-1">
      <h3 className="text-caption font-medium text-muted">{props.title}</h3>
      <div className="max-h-[calc(var(--space-12)*2.5)] overflow-hidden rounded-control bg-surface-2 px-3 py-2 text-small whitespace-pre-wrap text-muted [overflow-wrap:anywhere]">
        {!chat.loaded && chat.items.length === 0
          ? t("handoff.dialog.previewLoading")
          : preview.empty
            ? t("handoff.dialog.previewEmpty")
            : preview.shown}
      </div>
      {preview.more > 0 ? (
        <p className="text-caption text-faint">
          {preview.cut
            ? t("handoff.dialog.previewCut")
            : t("handoff.dialog.previewMore", { n: preview.more.toLocaleString() })}
        </p>
      ) : null}
    </section>
  );
}

function Footer(props: {
  busy: boolean;
  error: string | null;
  offline: boolean;
  disabled: boolean;
  disabledReason: string;
  /** In a bottom sheet the footer stays in view while the rest scrolls. */
  sticky?: boolean;
  onSubmit: () => void;
}) {
  return (
    <div
      data-testid="handoff-footer"
      className={cn(
        "flex flex-wrap items-center justify-end gap-2",
        props.sticky ? SHEET_FOOTER_CLASS : "w-full",
      )}
    >
      {props.error ? (
        <p
          role="alert"
          className="mr-auto flex-1 text-small text-danger"
          data-testid="handoff-error"
        >
          {props.error}
        </p>
      ) : null}
      <Button
        variant="primary"
        busy={props.busy}
        disabled={props.offline || props.disabled}
        disabledReason={props.disabledReason}
        onClick={props.onSubmit}
        data-testid="handoff-submit"
      >
        {props.error ? t("handoff.dialog.retry") : t("handoff.dialog.submit")}
      </Button>
    </div>
  );
}

type NewBotFields = {
  name: string;
  avatar: Bot["avatar"];
  connectionId: string;
};

/** "New bot…": a name and where it runs. The bot is made and handed the work in one step. */
function NewBotForm(props: {
  from: Bot;
  busy: boolean;
  error: string | null;
  offline: boolean;
  narrow: boolean;
  note: string;
  onNote: (note: string) => void;
  include: HandoffInclude;
  onInclude: (include: HandoffInclude) => void;
  onBack: () => void;
  onSubmit: (fields: NewBotFields) => void;
}) {
  const { bots } = useBots();
  const { ready } = useConnections();
  const [name, setName] = useState("");
  const [connectionId, setConnectionId] = useState<string | null>(
    ready.find((c) => c.id === props.from.connectionId)?.id ?? ready[0]?.id ?? null,
  );
  const [nameError, setNameError] = useState<string | null>(null);
  const nameId = useId();
  const runsOnId = useId();
  const noteId = useId();
  const avatar = useMemo(() => unusedAvatar(bots), [bots]);

  const submit = () => {
    if (props.busy) return;
    const trimmed = name.trim();
    if (!trimmed) {
      setNameError(t("handoff.dialog.newBotNameEmpty"));
      return;
    }
    if (!connectionId) return;
    props.onSubmit({ name: trimmed, avatar, connectionId });
  };

  return (
    <div className="flex flex-col gap-4" data-testid="handoff-new-bot-form">
      <button
        type="button"
        onClick={props.onBack}
        className="flex items-center gap-1 self-start rounded-control px-1 text-small text-muted hover:text-fg"
      >
        <ArrowLeft className="size-4" strokeWidth={1.5} aria-hidden="true" />
        {t("handoff.dialog.back")}
      </button>
      <div className="flex items-center gap-3">
        <BotAvatar shape={avatar.shape} color={avatar.color} size={40} animate={false} />
        <div className="flex min-w-0 flex-1 flex-col gap-1">
          <label htmlFor={nameId} className="text-caption font-medium text-muted">
            {t("handoff.dialog.newBotName")}
          </label>
          <Input
            id={nameId}
            data-testid="handoff-new-bot-name"
            value={name}
            maxLength={LIMITS.botName}
            invalid={nameError !== null}
            onChange={(e) => {
              setName(e.target.value);
              setNameError(null);
            }}
            onKeyDown={(e) => {
              if (e.key === "Enter") {
                e.preventDefault();
                submit();
              }
            }}
            autoFocus
          />
          {nameError ? (
            <p role="alert" className="text-small text-danger">
              {nameError}
            </p>
          ) : null}
        </div>
      </div>
      <div className="flex flex-col gap-1">
        <label htmlFor={runsOnId} className="text-caption font-medium text-muted">
          {t("handoff.dialog.newBotRunsOn")}
        </label>
        {ready.length > 0 ? (
          <Select
            id={runsOnId}
            value={connectionId ?? undefined}
            onValueChange={setConnectionId}
            className="w-full"
            options={ready.map((c) => ({ value: c.id, label: providerName(c) }))}
          />
        ) : (
          <p className="text-small text-muted">{t("handoff.dialog.noConnection")}</p>
        )}
      </div>
      <NoteAndInclude
        id={noteId}
        from={props.from}
        targetName={name.trim() || null}
        note={props.note}
        onNote={props.onNote}
        include={props.include}
        onInclude={props.onInclude}
        onEnter={submit}
      />
      <Footer
        busy={props.busy}
        error={props.error}
        offline={props.offline}
        disabled={!connectionId}
        disabledReason={
          props.offline ? t("handoff.dialog.offline") : t("handoff.dialog.noConnection")
        }
        sticky={props.narrow}
        onSubmit={submit}
      />
    </div>
  );
}
