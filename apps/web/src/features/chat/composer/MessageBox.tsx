import { cn } from "@kivobot/ui";
import { type ReactNode, useSyncExternalStore } from "react";

// The message box's shape (T47), shared by a bot's chat and a group chat. One rounded box:
// the chips, then the text at full width, then one tool row with Send at the right. At rest
// a 1 px border; while the text has focus a 2 px accent border drawn inside the box, so
// nothing moves. Reduced motion drops the fade.

/** The classes of the text area inside the box: no own ring, a thin scrollbar past the cap. */
export const messageTextClass =
  "block min-h-(--control-height) w-full resize-none bg-transparent px-3 py-1.5 font-prompt text-prompt text-fg outline-none placeholder:text-faint disabled:cursor-not-allowed coarse:text-(length:--size-prompt-touch) [scrollbar-color:var(--text-faint)_transparent] [scrollbar-width:thin]";

export function MessageBox(props: {
  /** Ask once, mentions, attachments, paste chips: whatever sits above the text. */
  chips?: ReactNode;
  /** The text area. */
  text: ReactNode;
  /** The tool row's left side, in Tab order. */
  tools?: ReactNode;
  /** Send or Stop, at the right of the tool row. */
  action: ReactNode;
  className?: string;
}) {
  return (
    <div
      data-testid="message-box"
      className={cn(
        "flex min-w-0 flex-col rounded-card border border-border bg-surface-2 pt-1.5",
        "transition-[border-color,box-shadow] duration-(--duration-press) ease-standard motion-reduce:transition-none",
        "has-[textarea:focus]:border-accent has-[textarea:focus]:shadow-[inset_0_0_0_1px_var(--accent)]",
        props.className,
      )}
    >
      {props.chips ? <div className="flex min-w-0 flex-col gap-1 px-1.5">{props.chips}</div> : null}
      {props.text}
      <div
        data-testid="message-tools"
        className="flex min-h-9 min-w-0 flex-nowrap items-center gap-0.5 px-1.5 pb-1.5"
      >
        {props.tools}
        <div className="min-w-0 flex-1" />
        {props.action}
      </div>
    </div>
  );
}

/**
 * True while an input method (Japanese, Chinese, Korean) is still composing, so Enter picks a
 * candidate and must not send. WebKit ends the composition before the key event and reports
 * key code 229 instead.
 */
export function isComposingKey(event: {
  keyCode: number;
  nativeEvent: { isComposing: boolean };
}): boolean {
  return event.nativeEvent.isComposing || event.keyCode === 229;
}

export type InputKind = "pointer" | "touch";

const COARSE = "(pointer: coarse)";

function subscribe(onChange: () => void): () => void {
  if (typeof matchMedia !== "function") return () => {};
  const query = matchMedia(COARSE);
  query.addEventListener("change", onChange);
  return () => query.removeEventListener("change", onChange);
}

/** "touch" on a coarse pointer (a phone, a tablet), else "pointer". */
export function inputKind(coarse: boolean): InputKind {
  return coarse ? "touch" : "pointer";
}

/** Whether this screen is used with a pointer or by touch, kept in step if it changes. */
export function useInputKind(): InputKind {
  const coarse = useSyncExternalStore(
    subscribe,
    () => (typeof matchMedia === "function" ? matchMedia(COARSE).matches : false),
    () => false,
  );
  return inputKind(coarse);
}
