import { X } from "lucide-react";
import { Dialog as D, Popover as P } from "radix-ui";
import { type ReactNode, useRef } from "react";
import { cn } from "../cn.ts";
import { IconButton } from "./Button.tsx";

export interface DialogProps {
  open?: boolean;
  defaultOpen?: boolean;
  onOpenChange?: (open: boolean) => void;
  /** The control that opens the dialog. Focus returns to it on close. */
  trigger?: ReactNode;
  title: ReactNode;
  description?: ReactNode;
  children?: ReactNode;
  /** The actions, placed at the bottom right. */
  footer?: ReactNode;
  /** The close button's label. */
  closeLabel?: string;
  /**
   * False blocks Esc and clicks outside, for work that must not stop by accident.
   * The close button still works. Default true.
   */
  dismissible?: boolean;
  /**
   * The content lays out its own header and close button (with `DialogClose`), for a large
   * sheet whose header is not a single row (Settings). `title` still names the dialog for
   * screen readers but is not drawn; the content shows it where it fits.
   */
  bare?: boolean;
  /**
   * Where focus goes on close when the dialog made something new to work in, such as the
   * chat of a group it created. Asked at close; null falls back to what opened the dialog.
   */
  finalFocus?: () => HTMLElement | null;
  className?: string;
}

/** Stops a dismiss event (Esc or a click outside) when the dialog is not dismissible. */
export function dismissGuard(
  dismissible: boolean,
): ((event: { preventDefault(): void }) => void) | undefined {
  return dismissible ? undefined : (event) => event.preventDefault();
}

/**
 * Radix gives focus back to the trigger a moment after a dialog or popover closes. When the
 * user has already moved on (opened the palette, clicked another control), that late move
 * would pull focus away from where they are and send their next keys to the old trigger.
 * So focus goes back only when it is lost: on the page body, or nowhere.
 */
export function keepMovedFocus(event: Event): void {
  const active = document.activeElement;
  if (active && active !== document.body && active.isConnected) event.preventDefault();
}

/**
 * Where focus goes when a dialog closes. Radix gives it back to a `trigger` only; a dialog
 * opened from code (a menu item, a shortcut, a button that sets state) left it on the page
 * body, so a keyboard user started again from the top (T46). Now it goes back to what had
 * focus when the dialog opened, while that is still on the page, unless focus has already
 * moved on (`keepMovedFocus`).
 */
export function returnFocus(
  event: Event,
  opener: HTMLElement | null,
  hasTrigger: boolean,
  final: HTMLElement | null = null,
): void {
  keepMovedFocus(event);
  if (event.defaultPrevented) return;
  const target = final?.isConnected ? final : hasTrigger ? null : opener;
  if (!target?.isConnected) return;
  event.preventDefault();
  target.focus();
}

/**
 * Radix moves focus inside a dialog without scrolling (Tab past the last control comes back to
 * the first). In a dialog taller than the window, at 200 % zoom for one, that left the focused
 * control out of sight. This brings it into view, and does nothing when it is already in view.
 */
export function keepFocusInView(event: {
  target: EventTarget | null;
  currentTarget: EventTarget | null;
}): void {
  const { target, currentTarget } = event;
  if (!(target instanceof HTMLElement) || !(currentTarget instanceof Node)) return;
  // Keyboard focus only: a click or a hover gives no nudge. React sends focus from portals
  // (an open Select's items) up the tree too; those are not in this dialog's box.
  if (!currentTarget.contains(target) || !target.matches(":focus-visible")) return;
  target.scrollIntoView?.({ block: "nearest", inline: "nearest" });
}

/**
 * One job per dialog. A title, the content, and the action at the bottom right.
 * Esc closes it, focus stays inside while open and returns to the trigger after.
 */
export function Dialog({
  open,
  defaultOpen,
  onOpenChange,
  trigger,
  title,
  description,
  children,
  footer,
  closeLabel = "Close",
  dismissible = true,
  bare = false,
  finalFocus,
  className,
}: DialogProps) {
  const guard = dismissGuard(dismissible);
  const opener = useRef<HTMLElement | null>(null);
  return (
    <D.Root open={open} defaultOpen={defaultOpen} onOpenChange={onOpenChange}>
      {trigger ? <D.Trigger asChild>{trigger}</D.Trigger> : null}
      <D.Portal>
        <D.Overlay className="kv-fade kv-scrim fixed inset-0 z-40" />
        <D.Content
          className={cn(
            "kv-open fixed top-1/2 left-1/2 z-50 flex max-h-[calc(100dvh-var(--space-12))] w-(--dialog-width) -translate-x-1/2 -translate-y-1/2 flex-col gap-4 overflow-auto rounded-dialog bg-surface-1 p-6 text-fg shadow-2",
            className,
          )}
          onEscapeKeyDown={guard}
          onOpenAutoFocus={() => {
            const active = document.activeElement;
            opener.current =
              active instanceof HTMLElement && active !== document.body ? active : null;
          }}
          onCloseAutoFocus={(event) => {
            returnFocus(event, opener.current, Boolean(trigger), finalFocus?.() ?? null);
            opener.current = null;
          }}
          onInteractOutside={guard}
          onFocus={keepFocusInView}
          {...(description ? {} : { "aria-describedby": undefined })}
        >
          {bare ? (
            <>
              <D.Title className="sr-only">{title}</D.Title>
              {description ? (
                <D.Description className="sr-only">{description}</D.Description>
              ) : null}
            </>
          ) : (
            <div className="flex items-start justify-between gap-4">
              <div className="flex flex-col gap-1">
                <D.Title className="text-title font-semibold">{title}</D.Title>
                {description ? (
                  <D.Description className="text-small text-muted">{description}</D.Description>
                ) : null}
              </div>
              <D.Close asChild>
                <IconButton label={closeLabel} noTooltip className="-mt-1 -mr-2">
                  <X className="size-4" strokeWidth={1.5} aria-hidden="true" />
                </IconButton>
              </D.Close>
            </div>
          )}
          {children}
          {footer ? <div className="flex justify-end gap-2 pt-2">{footer}</div> : null}
        </D.Content>
      </D.Portal>
    </D.Root>
  );
}

export interface PopoverProps {
  open?: boolean;
  defaultOpen?: boolean;
  onOpenChange?: (open: boolean) => void;
  trigger: ReactNode;
  children: ReactNode;
  side?: "top" | "right" | "bottom" | "left";
  align?: "start" | "center" | "end";
  /** Accessible name for the popover content. */
  label?: string;
  className?: string;
}

/** A small choice near what opened it. Never a form with more than three fields. */
export function Popover({
  open,
  defaultOpen,
  onOpenChange,
  trigger,
  children,
  side = "bottom",
  align = "start",
  label,
  className,
}: PopoverProps) {
  return (
    <P.Root open={open} defaultOpen={defaultOpen} onOpenChange={onOpenChange}>
      <P.Trigger asChild>{trigger}</P.Trigger>
      <P.Portal>
        <P.Content
          side={side}
          align={align}
          sideOffset={6}
          aria-label={label}
          onCloseAutoFocus={keepMovedFocus}
          className={cn(
            "kv-pop z-50 max-w-80 rounded-card bg-surface-1 p-3 text-body text-fg shadow-1",
            className,
          )}
        >
          {children}
        </P.Content>
      </P.Portal>
    </P.Root>
  );
}

export const PopoverClose = P.Close;
export const DialogClose = D.Close;
