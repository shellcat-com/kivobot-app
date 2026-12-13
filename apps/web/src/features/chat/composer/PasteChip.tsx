import { Button, Dialog, IconButton, Menu, Textarea } from "@kivobot/ui";
import { ClipboardPaste, Ellipsis, Paperclip, TextCursorInput, X } from "lucide-react";
import { useEffect, useLayoutEffect, useRef, useState } from "react";
import { t } from "../../../copy/en";
import { countLabel, type PasteChip } from "./pastes";

// A long paste, kept whole as a chip in the message box (T47). Click or Enter opens it to read
// and edit. Its menu puts the text into the message at the caret, or, when the message is too
// long to send, attaches it as a file. The cross removes it.
//
// Focus: "Put in message" sends it to the text. When a chip leaves another way (the cross,
// Attach as a file, Save with no text), focus goes to the chip that takes its place, or the
// last chip, or the text when none is left. A menu that closes with its chip still there
// gives focus back to its button.

const chipButton = "size-7! coarse:size-11!";

/**
 * Where focus goes when the chip at `index` leaves: the chip now at that place, else the last
 * chip, else the text.
 */
export function focusAfter<T>(remaining: ArrayLike<T> | undefined, index: number, text: T): T {
  if (!remaining || remaining.length === 0) return text;
  return remaining[Math.min(index, remaining.length - 1)] ?? text;
}

export function PasteChips(props: {
  pastes: PasteChip[];
  /** The message is over the limit, so the menu offers "Attach as a file". */
  over: boolean;
  /** Offline: attaching cannot upload. */
  offline?: boolean;
  /** The message's text area, where focus goes when the last chip leaves. */
  textArea(): HTMLElement | null;
  onSave(id: string, text: string): void;
  onPutIn(id: string): void;
  onAttach(id: string): void;
  onRemove(id: string): void;
}) {
  const [openId, setOpenId] = useState<string | null>(null);
  const [edit, setEdit] = useState("");
  /** Esc with unsaved changes asks first. */
  const [asking, setAsking] = useState(false);
  const list = useRef<HTMLUListElement>(null);
  const editBox = useRef<HTMLTextAreaElement>(null);
  const keepButton = useRef<HTMLButtonElement>(null);
  /** The chip a control is taking away, and its place, so focus has somewhere to go. */
  const leaving = useRef<{ id: string; index: number } | null>(null);
  /** The chip whose menu chose "Put in message". Its menu does not take focus back. */
  const putIn = useRef<string | null>(null);

  const next = (index: number): HTMLElement | null =>
    focusAfter(
      list.current?.querySelectorAll<HTMLElement>('[data-testid="paste-chip-open"]'),
      index,
      props.textArea(),
    );
  const gone = (id: string) => !props.pastes.some((p) => p.id === id);

  // A chip left. If focus went with it, move focus on. Focus that is somewhere else stays.
  useLayoutEffect(() => {
    const left = leaving.current;
    if (!left || !gone(left.id)) return;
    const active = document.activeElement;
    // Still inside the closing dialog: `finalFocus` below moves it when the dialog is gone.
    if (active && active !== document.body && active.isConnected) return;
    leaving.current = null;
    next(left.index)?.focus();
  });

  // The question takes focus on the safe answer, so Enter keeps the changes.
  useEffect(() => {
    if (asking) keepButton.current?.focus();
  }, [asking]);

  if (props.pastes.length === 0) return null;
  const opened = props.pastes.find((p) => p.id === openId) ?? null;
  const changed = opened !== null && edit !== opened.text;
  const close = () => {
    setOpenId(null);
    setAsking(false);
  };
  return (
    <>
      <ul
        ref={list}
        className="flex flex-wrap gap-1.5 px-1 pt-0.5 coarse:flex-nowrap coarse:overflow-x-auto coarse:[scrollbar-width:thin]"
        aria-label={t("composer.paste.chips")}
      >
        {props.pastes.map((paste, index) => {
          const count = countLabel(paste.text.length);
          const n = index + 1;
          return (
            <li
              key={paste.id}
              data-testid="paste-chip"
              className="flex h-8 max-w-full min-w-0 items-center gap-0.5 rounded-control bg-surface-3 pr-0.5 pl-0.5 coarse:h-11 coarse:shrink-0"
            >
              <button
                type="button"
                data-testid="paste-chip-open"
                aria-haspopup="dialog"
                onClick={() => {
                  leaving.current = null;
                  setEdit(paste.text);
                  setAsking(false);
                  setOpenId(paste.id);
                }}
                className="flex h-7 min-w-0 items-center gap-1.5 rounded-control px-1.5 text-caption text-fg hover:bg-(--hover-wash) coarse:h-11"
              >
                <ClipboardPaste
                  className="size-4 shrink-0 text-muted"
                  strokeWidth={1.5}
                  aria-hidden="true"
                />
                <span className="truncate whitespace-nowrap tabular-nums">
                  {t("composer.paste.chip", { count })}
                </span>
              </button>
              <Menu.Root>
                <Menu.Trigger asChild>
                  <IconButton
                    label={t("composer.paste.more", { n })}
                    data-testid="paste-chip-menu"
                    className={chipButton}
                  >
                    <Ellipsis className="size-4" strokeWidth={1.5} aria-hidden="true" />
                  </IconButton>
                </Menu.Trigger>
                <Menu.Content
                  side="top"
                  align="start"
                  aria-label={t("composer.paste.more", { n })}
                  onCloseAutoFocus={(event) => {
                    // Put in message moves focus to the text itself.
                    if (putIn.current === paste.id) event.preventDefault();
                  }}
                >
                  <Menu.Item
                    data-testid="paste-put-in"
                    icon={<TextCursorInput strokeWidth={1.5} aria-hidden="true" />}
                    onSelect={() => {
                      putIn.current = paste.id;
                      leaving.current = null;
                      props.onPutIn(paste.id);
                    }}
                  >
                    {t("composer.paste.putInMessage")}
                  </Menu.Item>
                  {props.over ? (
                    <Menu.Item
                      data-testid="paste-attach"
                      disabled={props.offline}
                      icon={<Paperclip strokeWidth={1.5} aria-hidden="true" />}
                      onSelect={() => {
                        // The chip leaves when the upload is done, or stays if it fails.
                        leaving.current = { id: paste.id, index };
                        props.onAttach(paste.id);
                      }}
                    >
                      {t("composer.paste.attachAsFile")}
                    </Menu.Item>
                  ) : null}
                </Menu.Content>
              </Menu.Root>
              <IconButton
                label={t("composer.paste.remove", { n })}
                data-testid="paste-chip-remove"
                className={chipButton}
                onClick={() => {
                  leaving.current = { id: paste.id, index };
                  props.onRemove(paste.id);
                }}
              >
                <X className="size-3.5" strokeWidth={1.5} aria-hidden="true" />
              </IconButton>
            </li>
          );
        })}
      </ul>
      <Dialog
        open={opened !== null}
        onOpenChange={(open) => {
          if (open) return;
          // Esc, a click outside, or the close button. Cancel closes without asking.
          if (changed) setAsking(true);
          else close();
        }}
        finalFocus={() => {
          const left = leaving.current;
          if (!left || !gone(left.id)) return null;
          leaving.current = null;
          return next(left.index);
        }}
        title={t("composer.paste.dialogTitle")}
        closeLabel={t("composer.paste.close")}
        className="w-[min(48rem,calc(100vw-var(--space-8)))]!"
        footer={
          asking ? (
            <>
              <p
                role="alert"
                data-testid="paste-discard-ask"
                className="mr-auto self-center text-body text-fg"
              >
                {t("composer.paste.discardAsk")}
              </p>
              <Button variant="text" data-testid="paste-discard" onClick={close}>
                {t("composer.paste.discard")}
              </Button>
              <Button
                variant="primary"
                data-testid="paste-keep-editing"
                ref={keepButton}
                onClick={() => {
                  setAsking(false);
                  editBox.current?.focus();
                }}
              >
                {t("composer.paste.keepEditing")}
              </Button>
            </>
          ) : (
            <>
              <Button variant="text" onClick={close}>
                {t("composer.paste.cancel")}
              </Button>
              <Button
                variant="primary"
                data-testid="paste-save"
                onClick={() => {
                  if (opened) {
                    // Saved with no text, the chip leaves.
                    if (edit.length === 0) {
                      leaving.current = {
                        id: opened.id,
                        index: props.pastes.findIndex((p) => p.id === opened.id),
                      };
                    }
                    props.onSave(opened.id, edit);
                  }
                  close();
                }}
              >
                {t("composer.paste.save")}
              </Button>
            </>
          )
        }
      >
        <Textarea
          ref={editBox}
          prompt
          data-testid="paste-edit"
          aria-label={t("composer.paste.dialogLabel", { count: countLabel(edit.length) })}
          value={edit}
          onChange={(e) => setEdit(e.target.value)}
          rows={14}
          className="max-h-[60dvh] min-h-40 [scrollbar-width:thin]"
        />
        <p className="text-caption text-muted tabular-nums" aria-hidden="true">
          {t("composer.paste.chip", { count: countLabel(edit.length) })}
        </p>
      </Dialog>
    </>
  );
}
