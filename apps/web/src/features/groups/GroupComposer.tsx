import type { Bot, Group } from "@kivobot/contracts";
import { Button, IconButton } from "@kivobot/ui";
import { ArrowUp, Square } from "lucide-react";
import { type KeyboardEvent, useCallback, useMemo, useRef, useState } from "react";
import { t } from "../../copy/en";
import { clientIdFor, type PendingSend, useBots, useConnectionStatus } from "../../hooks";
import { groupChatKey } from "../../state/types";
import { useGrow } from "../chat/composer/grow";
import { isComposingKey, MessageBox, messageTextClass } from "../chat/composer/MessageBox";
import { useComposerStore } from "../chat/composer/store";
import { useMentionBox } from "../handoff/MentionPicker";
import { goesToText, recipientsFor } from "./logic";

/**
 * The group's message box (T41), in the same box as a bot's chat (T47): it grows with the
 * text, then scrolls, and Send sits at the right of the tool row. Enter sends, Shift+Enter
 * adds a line. `@` lists the members; the line under the box says who the message goes to.
 * While anyone in the group works and the box is empty, the button is Stop everyone. Text
 * only: files go to one bot at a time, in its own chat.
 */
export function GroupComposer(props: {
  group: Group;
  members: Bot[];
  working: boolean;
  send(text: string, options: { clientId: string; mentions: string[] }): Promise<unknown>;
  stop(): Promise<unknown>;
  onSent?: () => void;
}) {
  const { group, members } = props;
  const key = groupChatKey(group.id);
  const { connection } = useConnectionStatus();
  const { bots: everyBot } = useBots();
  const text = useComposerStore((s) => s.drafts[key] ?? "");
  const setDraft = useComposerStore((s) => s.setDraft);
  const box = useRef<HTMLTextAreaElement>(null);
  const [pending, setPending] = useState<PendingSend | null>(null);
  const [failed, setFailed] = useState<{ text: string; mentions: string[]; reason: string } | null>(
    null,
  );
  const [stopping, setStopping] = useState(false);
  const [notice, setNotice] = useState<string | null>(null);
  const offline = connection !== "open";
  const tooFew = members.length < 2;
  const mention = useMentionBox({
    botId: key,
    text,
    setText: (value) => setDraft(key, value),
    box,
    pool: members,
  });
  const goesTo = useMemo(
    () => goesToText(recipientsFor(group, members, text, mention.mentions, everyBot)),
    [group, members, text, mention.mentions, everyBot],
  );

  useGrow(box, text);

  const deliver = useCallback(
    async (value: string, mentions: string[], retry = false) => {
      // A retry of the same words reuses the id, so the daemon makes one message.
      const id = clientIdFor(pending, value);
      setPending(null);
      setFailed(null);
      setNotice(null);
      const draft = useComposerStore.getState().drafts[key] ?? "";
      setDraft(key, retry && draft.trim() !== value.trim() ? draft : "");
      try {
        await props.send(value, { clientId: id, mentions });
        mention.clear(mentions, useComposerStore.getState().drafts[key] ?? "");
        props.onSent?.();
      } catch (e) {
        setPending({ text: value, clientId: id });
        if ((useComposerStore.getState().drafts[key] ?? "").length === 0) setDraft(key, value);
        setFailed({ text: value, mentions, reason: e instanceof Error ? e.message : String(e) });
      }
    },
    [pending, props, key, setDraft, mention],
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

  const empty = text.trim().length === 0;
  const submit = () => {
    const value = text.trim();
    if (value.length === 0 || offline || tooFew) return;
    void deliver(value, mention.mentions);
  };

  const onKeyDown = (event: KeyboardEvent<HTMLTextAreaElement>) => {
    if (mention.onKeyDown(event)) return;
    if (event.key !== "Enter" || event.shiftKey || isComposingKey(event)) return;
    event.preventDefault();
    submit();
  };

  const hintId = `group-goes-to-${group.id}`;
  return (
    <div className="relative flex flex-col gap-1">
      {mention.picker}
      <MessageBox
        chips={mention.chips}
        text={
          <textarea
            ref={box}
            data-testid="group-composer-input"
            value={text}
            rows={1}
            aria-label={t("groups.chat.label", { name: group.name })}
            aria-describedby={hintId}
            placeholder={t("groups.chat.placeholder", { name: group.name })}
            disabled={tooFew}
            {...mention.inputProps}
            onChange={(e) => {
              setDraft(key, e.target.value);
              mention.onChange(e.target.value, e.target.selectionStart ?? e.target.value.length);
            }}
            onKeyDown={onKeyDown}
            // The box shows focus with its border; the app-wide ring would draw a second.
            style={{ outline: "none" }}
            className={messageTextClass}
          />
        }
        action={
          props.working && empty ? (
            <IconButton
              label={t("groups.chat.stop")}
              data-testid="group-stop"
              variant="secondary"
              busy={stopping}
              disabled={offline}
              disabledReason={t("chat.offlineReason")}
              onClick={() => void stop()}
            >
              <Square
                className="size-3.5"
                fill="currentColor"
                strokeWidth={1.5}
                aria-hidden="true"
              />
            </IconButton>
          ) : (
            <IconButton
              label={t("groups.chat.send")}
              data-testid="group-send"
              variant="primary"
              disabled={offline || empty || tooFew}
              disabledReason={offline ? t("chat.offlineReason") : undefined}
              onClick={submit}
            >
              <ArrowUp className="size-4" strokeWidth={2} aria-hidden="true" />
            </IconButton>
          )
        }
      />
      {failed ? (
        <p role="alert" className="flex flex-wrap items-center gap-2 px-2 text-caption text-danger">
          {t("groups.chat.couldNotSend", { reason: failed.reason })}
          <Button onClick={() => void deliver(failed.text, failed.mentions, true)}>
            {t("groups.chat.retry")}
          </Button>
        </p>
      ) : notice ? (
        <p role="alert" className="px-2 text-caption text-danger">
          {notice}
        </p>
      ) : null}
      <p id={hintId} data-testid="group-goes-to" className="truncate px-2 text-caption text-muted">
        {offline ? t("chat.offlineReason") : goesTo}
      </p>
    </div>
  );
}
