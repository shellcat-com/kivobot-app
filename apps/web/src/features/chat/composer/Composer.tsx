import type { Bot } from "@kivobot/contracts";
import { Button, Dialog, formatShortcut, IconButton } from "@kivobot/ui";
import { ArrowUp, MessageSquareShare, Square, X } from "lucide-react";
import {
  type KeyboardEvent,
  type Ref,
  useCallback,
  useEffect,
  useImperativeHandle,
  useRef,
  useState,
} from "react";
import { t } from "../../../copy/en";
import { clientIdFor, type PendingSend, useBots, useConnectionStatus } from "../../../hooks";
import { AttachButtons } from "../../attachments/AttachButtons";
import { AttachmentNotices } from "../../attachments/AttachmentNotices";
import { AttachmentTray } from "../../attachments/AttachmentTray";
import { clearSent, type DraftAttachment, useAttachments } from "../../attachments/store";
import { useDropAndPaste } from "../../attachments/useDropAndPaste";
import { useMentionBox } from "../../handoff/MentionPicker";
import { parseCommand } from "../logic/commands";
import { attachPaste } from "./attachPaste";
import { useGrow } from "./grow";
import {
  type InputKind,
  isComposingKey,
  MessageBox,
  messageTextClass,
  useInputKind,
} from "./MessageBox";
import { ModelPicker, type PickerLine } from "./ModelPicker";
import { onceKey, onceParams, useOnceStore } from "./once";
import { PasteChips } from "./PasteChip";
import {
  composeMessage,
  countLabel,
  insertAt,
  makesChip,
  messageLength,
  overLimit,
  type PasteChip,
} from "./pastes";
import { useComposerStore, usePastes } from "./store";
import { WORKING_STATES } from "./working";

export { WORKING_STATES } from "./working";

const NO_ATTACHMENTS: DraftAttachment[] = [];

/** The draft a message came from: the typed text and the chips. A failed send puts it back. */
type DraftParts = { text: string; pastes: PasteChip[] };

export type SendOptions = {
  clientId: string;
  sendNow?: boolean;
  mentions?: string[];
  /** "Ask once" (T33): a one-off helper on this model answers instead of the bot. */
  once?: { connectionId: string; model?: string; effort?: string };
  /** Ids of the attachments that go with the message (T37). */
  attachments?: string[];
};

export interface ComposerHandle {
  focus(): void;
}

/**
 * The message box after Retry on a failed message. A box that still holds the failed words
 * empties, since those words are now sent. Anything else is a new draft and stays.
 */
export function draftAfterRetry(draft: string, failedText: string): string {
  return draft.trim() === failedText.trim() ? "" : draft;
}

/**
 * What the message box says before the user types. With a pointer it also names the keys;
 * on touch it stays short. A card that waits for the user changes it.
 */
export function placeholderFor(
  bot: Pick<Bot, "name">,
  open: "question" | "approval" | null,
  input?: InputKind,
): string {
  if (open === "question") return t("chat.placeholderQuestion");
  if (open === "approval") return t("chat.placeholderApproval");
  if (input === "pointer") return t("composer.placeholderPointer", { name: bot.name });
  return t("chat.placeholder", { name: bot.name });
}

/**
 * The message box. It grows with the text up to 40 % of the window, then scrolls; Enter sends
 * and Shift+Enter adds a line. It is never locked: while the bot works, Enter adds the
 * message to the queue and Cmd+Enter sends it now, stopping the current work. The tool row
 * under the text holds Attach, Snapshot, the model picker, and at the right one button that
 * is Send, or Stop while the bot works. A paste over 2,000 characters becomes a chip.
 * `/new` starts a new conversation and `/stop` stops the bot.
 */
export function Composer(props: {
  bot: Bot;
  /** The kind of card that waits for the user, which changes the placeholder. */
  openCard: "question" | "approval" | null;
  send(text: string, options: SendOptions): Promise<unknown>;
  stop(): Promise<unknown>;
  /** Called after a message is accepted, so the transcript can show it. */
  onSent?: () => void;
  ref?: Ref<ComposerHandle>;
}) {
  const { bot } = props;
  const { connection } = useConnectionStatus();
  const { resetConversation } = useBots();
  const text = useComposerStore((s) => s.drafts[bot.id] ?? "");
  const setDraft = useComposerStore((s) => s.setDraft);
  const pastes = usePastes(bot.id);
  const focusRequest = useComposerStore((s) => s.focusRequests[bot.id] ?? 0);
  const box = useRef<HTMLTextAreaElement>(null);
  const input = useInputKind();
  const [pending, setPending] = useState<PendingSend | null>(null);
  const [failed, setFailed] = useState<{
    text: string;
    sendNow: boolean;
    mentions: string[];
    attachments: string[];
    parts: DraftParts | null;
    reason: string;
  } | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  /** A quiet line under the box, such as "your mentions stay" after Ask once. */
  const [info, setInfo] = useState<string | null>(null);
  /** The model picker's own line: switching, or why a change failed. */
  const [pickerLine, setPickerLine] = useState<PickerLine | null>(null);
  /** Told to a screen reader when a long paste becomes a chip. */
  const [pasteNote, setPasteNote] = useState("");
  /** An "Ask once" message to a provider billed per token, waiting for Allow once. */
  const [costAsk, setCostAsk] = useState<{
    value: string;
    sendNow: boolean;
    mentions: string[];
    retry: boolean;
    parts: DraftParts | null;
    label: string;
  } | null>(null);
  // Attachments (T37): files uploaded for the next message, shown as chips above the text.
  const drafted = useAttachments((s) => s.drafts[bot.id] ?? NO_ATTACHMENTS);
  const readyIds = drafted.flatMap((d) =>
    d.status === "ready" && d.attachment ? [d.attachment.id] : [],
  );
  const uploading = drafted.some((d) => d.status === "uploading");
  const root = useRef<HTMLDivElement>(null);
  const [stopping, setStopping] = useState(false);
  const offline = connection !== "open";
  const working = WORKING_STATES.has(bot.status.state);
  // "Ask once" from the model picker: the next message goes to that model, not the bot.
  const once = useOnceStore((s) => s.targets[bot.id] ?? null);
  const clearOnce = useOnceStore((s) => s.clear);
  const drop = useDropAndPaste(bot.id, bot.name, root, !offline);
  // `@` mentions (T24): chips above the text and a list of bots above the box.
  const mention = useMentionBox({
    botId: bot.id,
    text,
    setText: (value) => setDraft(bot.id, value),
    box,
  });
  // The length of the whole message as it would be sent: the typed text, then each paste chip.
  const length = messageLength(text, pastes);
  const tooLong = overLimit(length);
  /** Chips whose "Attach as a file" upload is still going, so a second click does nothing. */
  const attaching = useRef(new Set<string>());

  useImperativeHandle(props.ref, () => ({ focus: () => box.current?.focus() }), []);

  // Focus moves here only when the user asked for it (a card's "Something else", Quote).
  const seenRequest = useRef(focusRequest);
  useEffect(() => {
    if (focusRequest !== seenRequest.current) {
      seenRequest.current = focusRequest;
      box.current?.focus();
    }
  }, [focusRequest]);

  useGrow(box, text);

  const deliver = useCallback(
    // `mentions` are the chips this message had when it was first sent. They stay with it, so
    // a retry sends the same ones even after the user has typed a new draft with its own.
    // `parts` is the draft the message came from, put back if the send fails.
    async (
      value: string,
      sendNow: boolean,
      mentions: string[],
      attachments: string[],
      retry = false,
      costAllowed = false,
      parts: DraftParts | null = null,
    ) => {
      // Read at send time, so a retry after the chip was removed goes to the bot.
      const target = useOnceStore.getState().targets[bot.id];
      // "Ask once" takes text only (T37). Nothing is sent and nothing is lost.
      if (target && attachments.length > 0) {
        setNotice(t("attachments.noAskOnce", { name: bot.name }));
        return;
      }
      // A provider billed per token asks first, as a helper's cost card does (4.20).
      if (target?.billing === "api_key" && !costAllowed) {
        setCostAsk({ value, sendNow, mentions, retry, parts, label: target.label });
        return;
      }
      // The same words with other attachments are a new message, so they get a new id.
      const targetKey =
        attachments.length > 0
          ? `${onceKey(target) ?? "bot"}+${attachments.join(",")}`
          : onceKey(target);
      // `pending` is set only by a failed send. A retry to the same place reuses its id, so the
      // daemon makes one message. The same words sent twice on purpose get two ids.
      const id = clientIdFor(pending, value, undefined, targetKey);
      setPending(null);
      setFailed(null);
      setInfo(null);
      setNotice(null);
      // A retry sends the failed words, not the box: a draft typed since stays.
      const store = useComposerStore.getState();
      const draft = store.drafts[bot.id] ?? "";
      const draftPastes = store.pastes[bot.id] ?? [];
      const keep = retry && draftAfterRetry(composeMessage(draft, draftPastes), value) !== "";
      if (!keep) {
        setDraft(bot.id, "");
        if (draftPastes.length > 0) store.setPastes(bot.id, []);
      }
      try {
        await props.send(
          value,
          target
            ? { clientId: id, once: onceParams(target, costAllowed) }
            : {
                clientId: id,
                ...(sendNow ? { sendNow: true } : {}),
                ...(mentions.length > 0 ? { mentions } : {}),
                ...(attachments.length > 0 ? { attachments } : {}),
              },
        );
        if (attachments.length > 0) clearSent(bot.id, attachments);
        if (target) {
          clearOnce(bot.id);
          // A one-off helper cannot read other chats, so @ mentions stay for the next message
          // to the bot.
          if (mentions.length > 0) setInfo(t("picker.once.mentionsKept", { bot: bot.name }));
        } else {
          // Only the chips that were sent leave. Ones added meanwhile are the next message's.
          mention.clear(mentions, useComposerStore.getState().drafts[bot.id] ?? "");
        }
        props.onSent?.();
      } catch (e) {
        setPending({ text: value, clientId: id, target: targetKey });
        // Keep the words, unless the user already typed something new.
        const now = useComposerStore.getState();
        const empty =
          (now.drafts[bot.id] ?? "").length === 0 && (now.pastes[bot.id] ?? []).length === 0;
        if (empty) {
          setDraft(bot.id, parts ? parts.text : value);
          if (parts && parts.pastes.length > 0) now.setPastes(bot.id, parts.pastes);
        }
        setFailed({
          text: value,
          sendNow,
          mentions,
          attachments,
          parts,
          reason: e instanceof Error ? e.message : String(e),
        });
      }
    },
    [pending, props, bot.id, bot.name, setDraft, mention, clearOnce],
  );

  const stop = useCallback(async () => {
    setStopping(true);
    setNotice(null);
    try {
      await props.stop();
    } catch (e) {
      setNotice(t("chat.couldNotStop", { reason: e instanceof Error ? e.message : String(e) }));
    } finally {
      setStopping(false);
    }
  }, [props]);

  const submit = async (sendNow: boolean) => {
    if ((length === 0 && readyIds.length === 0) || offline || uploading || tooLong) return;
    const value = composeMessage(text, pastes);
    const command = pastes.length === 0 ? parseCommand(value) : null;
    if (command === "stop") {
      setDraft(bot.id, "");
      await stop();
      return;
    }
    if (command === "new") {
      setDraft(bot.id, "");
      try {
        await resetConversation(bot.id);
        setNotice(null);
      } catch (e) {
        setNotice(t("chat.couldNotReset", { reason: e instanceof Error ? e.message : String(e) }));
      }
      return;
    }
    await deliver(value, sendNow && working, mention.mentions, readyIds, false, false, {
      text,
      pastes,
    });
  };

  const onKeyDown = (event: KeyboardEvent<HTMLTextAreaElement>) => {
    if (mention.onKeyDown(event)) return;
    if (event.key !== "Enter" || event.shiftKey || isComposingKey(event)) return;
    event.preventDefault();
    void submit(event.metaKey || event.ctrlKey);
  };

  /** Moves focus to the text with the caret at `caret`, after the draft has changed. */
  const focusText = (caret: number) => {
    requestAnimationFrame(() => {
      const area = box.current;
      if (!area) return;
      area.focus();
      area.setSelectionRange(caret, caret);
    });
  };

  /** "Put in message": the chip's text goes into the text at the caret, and the chip goes. */
  const putIn = (id: string) => {
    const paste = pastes.find((p) => p.id === id);
    const el = box.current;
    if (!paste) return;
    const start = el?.selectionStart ?? text.length;
    const end = el?.selectionEnd ?? start;
    const next = insertAt(text, paste.text, start, end);
    useComposerStore.getState().removePaste(bot.id, id);
    setDraft(bot.id, next.text);
    // The user chose this, so the text takes focus with the caret after the inserted words.
    focusText(next.caret);
  };

  /**
   * "Attach as a file": the chip's text uploads as pasted-text.txt. The chip goes only when
   * the file is attached. A refused or failed upload keeps it, and the line under the box
   * says why.
   */
  const attach = (id: string) => {
    const paste = pastes.find((p) => p.id === id);
    if (!paste || attaching.current.has(id)) return;
    attaching.current.add(id);
    void attachPaste(bot.id, paste.text).then((attached) => {
      attaching.current.delete(id);
      if (!attached) return;
      const store = useComposerStore.getState();
      // A chip edited while it uploaded stays, since the file holds the older words.
      const now = (store.pastes[bot.id] ?? []).find((p) => p.id === id);
      if (now?.text === paste.text) store.removePaste(bot.id, id);
    });
  };

  const empty = length === 0 && readyIds.length === 0;
  const sendNowKeys = formatShortcut("mod+enter");
  const sendReason = offline
    ? t("chat.offlineReason")
    : uploading
      ? t("attachments.waitForUploads")
      : tooLong
        ? t("composer.overLimit")
        : undefined;
  const limitId = `composer-limit-${bot.id}`;
  const describedBy = offline ? `composer-reason-${bot.id}` : tooLong ? limitId : undefined;

  const chips = (
    <>
      {once ? (
        <div
          className="flex min-w-0 items-center gap-1.5 self-start rounded-full bg-surface-3 py-0.5 pr-0.5 pl-2 text-caption text-fg"
          data-testid="once-chip"
        >
          <MessageSquareShare
            className="size-3.5 shrink-0 text-muted"
            strokeWidth={1.5}
            aria-hidden="true"
          />
          <span className="truncate">{t("picker.once.chip", { model: once.label })}</span>
          <IconButton
            label={t("picker.once.remove", { bot: bot.name })}
            data-testid="once-chip-remove"
            className="size-6!"
            onClick={() => clearOnce(bot.id)}
          >
            <X className="size-3.5" strokeWidth={1.5} aria-hidden="true" />
          </IconButton>
        </div>
      ) : null}
      {mention.chips}
      <AttachmentTray botId={bot.id} />
      <PasteChips
        pastes={pastes}
        over={tooLong}
        offline={offline}
        textArea={() => box.current}
        onSave={(id, value) => {
          const store = useComposerStore.getState();
          if (value.length === 0) store.removePaste(bot.id, id);
          else store.updatePaste(bot.id, id, value);
        }}
        onPutIn={putIn}
        onAttach={attach}
        onRemove={(id) => useComposerStore.getState().removePaste(bot.id, id)}
      />
    </>
  );

  const textArea = (
    <textarea
      ref={box}
      data-testid="composer-input"
      value={text}
      rows={1}
      aria-label={t("chat.messageLabel", { name: bot.name })}
      aria-describedby={describedBy}
      placeholder={placeholderFor(bot, props.openCard, input)}
      {...mention.inputProps}
      onChange={(e) => {
        setDraft(bot.id, e.target.value);
        mention.onChange(e.target.value, e.target.selectionStart ?? e.target.value.length);
      }}
      onKeyDown={onKeyDown}
      onPaste={(event) => {
        // Files become attachments; a long text becomes a chip; a pasted bot link still
        // becomes a mention chip.
        drop.onPaste(event);
        if (event.defaultPrevented) return;
        const pasted = event.clipboardData?.getData("text/plain") ?? "";
        if (makesChip(pasted, pastes.length)) {
          event.preventDefault();
          // A paste takes the place of the selected text, also when it becomes a chip.
          const area = event.currentTarget;
          if (area.selectionStart !== area.selectionEnd) {
            const cut = insertAt(text, "", area.selectionStart, area.selectionEnd);
            setDraft(bot.id, cut.text);
            focusText(cut.caret);
          }
          useComposerStore.getState().addPaste(bot.id, pasted);
          setPasteNote(t("composer.paste.added", { count: countLabel(pasted.length) }));
          return;
        }
        mention.inputProps.onPaste(event);
      }}
      // The box around it shows focus with its border; the app-wide ring would draw a second.
      style={{ outline: "none" }}
      className={messageTextClass}
    />
  );

  const action = working ? (
    <IconButton
      label={t("chat.stop")}
      data-testid="composer-stop"
      variant="secondary"
      busy={stopping}
      disabled={offline}
      disabledReason={t("chat.offlineReason")}
      onClick={() => void stop()}
    >
      <Square className="size-3.5" fill="currentColor" strokeWidth={1.5} aria-hidden="true" />
    </IconButton>
  ) : (
    <IconButton
      label={t("chat.send")}
      data-testid="composer-send"
      variant="primary"
      disabled={offline || empty || uploading || tooLong}
      disabledReason={sendReason}
      onClick={() => void submit(false)}
    >
      <ArrowUp className="size-4" strokeWidth={2} aria-hidden="true" />
    </IconButton>
  );

  return (
    <div ref={root} className="relative flex flex-col gap-1">
      {mention.picker}
      {drop.overlay}
      <MessageBox
        chips={chips}
        text={textArea}
        tools={
          <>
            <AttachButtons
              botId={bot.id}
              botName={bot.name}
              disabled={offline}
              disabledReason={t("chat.offlineReason")}
            />
            <ModelPicker bot={bot} disabled={offline} onLine={setPickerLine} />
          </>
        }
        action={action}
      />
      <p className="sr-only" aria-live="polite" data-testid="paste-announcer">
        {pasteNote}
      </p>
      {pickerLine ? (
        <p
          role={pickerLine.tone === "alert" ? "alert" : "status"}
          data-testid={pickerLine.tone === "alert" ? "picker-error" : "picker-status"}
          className={
            pickerLine.tone === "alert"
              ? "px-2 text-caption text-danger"
              : "px-2 text-caption text-muted"
          }
        >
          {pickerLine.text}
        </p>
      ) : null}
      {offline ? (
        <p id={`composer-reason-${bot.id}`} className="px-2 text-caption text-muted">
          {t("chat.offlineReason")}
        </p>
      ) : tooLong ? (
        <p id={limitId} data-testid="composer-limit" className="px-2 text-caption text-muted">
          {t("composer.overLimit")}
        </p>
      ) : failed ? (
        <p role="alert" className="flex flex-wrap items-center gap-2 px-2 text-caption text-danger">
          {t("chat.couldNotSend", { reason: failed.reason })}
          <Button
            onClick={() =>
              void deliver(
                failed.text,
                failed.sendNow,
                failed.mentions,
                failed.attachments,
                true,
                false,
                failed.parts,
              )
            }
          >
            {t("chat.retrySend")}
          </Button>
        </p>
      ) : notice ? (
        <p role="alert" className="px-2 text-caption text-danger">
          {notice}
        </p>
      ) : info ? (
        <p role="status" className="px-2 text-caption text-muted" data-testid="composer-info">
          {info}
        </p>
      ) : working ? (
        <p className="px-2 text-caption text-faint">
          {t("chat.sendNowHint", { keys: sendNowKeys })}
        </p>
      ) : null}
      <AttachmentNotices botId={bot.id} />
      <Dialog
        open={costAsk !== null}
        onOpenChange={(open) => {
          if (!open) setCostAsk(null);
        }}
        title={t("picker.cost.title", { model: costAsk?.label ?? "" })}
        closeLabel={t("picker.cost.cancel")}
        footer={
          <>
            <Button variant="text" onClick={() => setCostAsk(null)}>
              {t("picker.cost.cancel")}
            </Button>
            <Button
              variant="primary"
              data-testid="cost-allow"
              onClick={() => {
                const ask = costAsk;
                setCostAsk(null);
                if (ask) {
                  void deliver(
                    ask.value,
                    ask.sendNow,
                    ask.mentions,
                    [],
                    ask.retry,
                    true,
                    ask.parts,
                  );
                }
              }}
            >
              {t("picker.cost.allow")}
            </Button>
          </>
        }
      >
        <p className="text-body" data-testid="cost-warning">
          {t("picker.cost.warning", { model: costAsk?.label ?? "" })}
        </p>
      </Dialog>
    </div>
  );
}
