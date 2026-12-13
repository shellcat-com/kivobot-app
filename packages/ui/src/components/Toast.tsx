import { X } from "lucide-react";
import { Toast as T } from "radix-ui";
import type { ReactNode } from "react";
import { buttonClass } from "./Button.tsx";

/** Notices leave after five seconds (DESIGN.md, Notice). */
export const TOAST_DURATION_MS = 5000;

/**
 * Where notices sit: at the bottom, in the middle, above the message box when one is on
 * screen. The chat writes `--notice-bottom` (the height the message box takes up from the
 * bottom of the window), so a notice never covers it.
 */
export const noticeAreaClass =
  // The area itself lets clicks through: empty, it still covers a strip at the bottom.
  "pointer-events-none fixed bottom-(--notice-bottom) left-1/2 z-50 m-0 flex w-(--notice-width) -translate-x-1/2 list-none flex-col gap-2 p-4";

/**
 * A ref callback for something fixed at the bottom of the window, such as the message box or
 * the phone's bottom bar. It writes how far that thing reaches up as `--notice-bottom`, so
 * notices sit above it, and follows it as it grows. The value goes when it unmounts.
 */
export function keepNoticesAbove(el: HTMLElement | null): (() => void) | undefined {
  if (!el) return;
  const root = document.documentElement;
  const update = () => {
    const reach = Math.max(0, window.innerHeight - el.getBoundingClientRect().top);
    root.style.setProperty("--notice-bottom", `${Math.round(reach)}px`);
  };
  update();
  const observer = new ResizeObserver(update);
  observer.observe(el);
  window.addEventListener("resize", update);
  return () => {
    observer.disconnect();
    window.removeEventListener("resize", update);
    root.style.removeProperty("--notice-bottom");
  };
}

export function ToastProvider({ children }: { children: ReactNode }) {
  return (
    <T.Provider duration={TOAST_DURATION_MS} swipeDirection="down" label="Notifications">
      {children}
      <T.Viewport className={noticeAreaClass} />
    </T.Provider>
  );
}

export interface ToastProps {
  open?: boolean;
  onOpenChange?: (open: boolean) => void;
  /** One short line. */
  title: ReactNode;
  /** An optional Undo or similar action. */
  action?: { label: string; altText: string; onAction: () => void };
  closeLabel?: string;
  duration?: number;
}

/** A short line at the bottom with an optional Undo. Put it inside a ToastProvider. */
export function Toast({
  open,
  onOpenChange,
  title,
  action,
  closeLabel = "Dismiss",
  duration,
}: ToastProps) {
  return (
    <T.Root
      open={open}
      onOpenChange={onOpenChange}
      duration={duration}
      className="kv-rise pointer-events-auto flex items-center gap-3 rounded-card bg-surface-1 py-2 pr-2 pl-4 text-body text-fg shadow-2"
    >
      <T.Title className="min-w-0 flex-1 truncate">{title}</T.Title>
      {action ? (
        <T.Action altText={action.altText} asChild>
          <button type="button" className={buttonClass("text")} onClick={action.onAction}>
            {action.label}
          </button>
        </T.Action>
      ) : null}
      <T.Close
        aria-label={closeLabel}
        className="inline-flex size-(--control-height) items-center justify-center rounded-control text-muted hover:bg-surface-3 hover:text-fg"
      >
        <X className="size-4" strokeWidth={1.5} aria-hidden="true" />
      </T.Close>
    </T.Root>
  );
}
