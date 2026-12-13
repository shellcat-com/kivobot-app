import type { ButtonHTMLAttributes, MouseEvent, ReactNode, Ref } from "react";
import { useId } from "react";
import { cn } from "../cn.ts";
import { Tooltip } from "./Tooltip.tsx";

export type ButtonVariant = "primary" | "secondary" | "text" | "danger";
export type ButtonSize = "md" | "lg";

export interface ButtonProps extends ButtonHTMLAttributes<HTMLButtonElement> {
  /** Primary: one per surface. Danger: only for the destructive step itself. */
  variant?: ButtonVariant;
  size?: ButtonSize;
  /** Shows a spinner inside the button and blocks clicks. */
  busy?: boolean;
  /** Says why the button is disabled. Shown on hover and focus; the button stays focusable. */
  disabledReason?: string;
  /** An icon before the label. */
  icon?: ReactNode;
  /** A square button with no side padding, for an icon alone. IconButton sets it. */
  square?: boolean;
  ref?: Ref<HTMLButtonElement>;
}

const base =
  "relative inline-flex select-none items-center justify-center gap-2 whitespace-nowrap rounded-control font-ui text-body font-medium";

const variants: Record<ButtonVariant, string> = {
  primary: "bg-accent text-ink-on-fill hover:bg-(--accent-hover) active:bg-(--accent-press)",
  secondary: "bg-surface-3 text-fg hover:bg-(--surface-3-hover) active:bg-(--surface-3-press)",
  text: "bg-transparent text-fg hover:bg-surface-3 active:bg-(--surface-3-hover)",
  danger: "bg-danger text-ink-on-fill hover:bg-(--danger-hover) active:bg-(--danger-press)",
};

const sizes: Record<ButtonSize, string> = {
  md: "h-(--control-height) min-w-(--control-height) px-3",
  lg: "h-(--control-height-lg) min-w-(--control-height-lg) px-4",
};

// `cn` only joins classes, so a square button needs its own size class rather than a `px-0`
// added after `px-3` (both exist in the CSS, and the later rule wins).
const squareSizes: Record<ButtonSize, string> = {
  md: "size-(--control-height) shrink-0 px-0",
  lg: "size-(--control-height-lg) shrink-0 px-0",
};

const inactive =
  "aria-disabled:cursor-not-allowed aria-disabled:opacity-50 aria-busy:cursor-progress";

export function buttonClass(
  variant: ButtonVariant = "secondary",
  size: ButtonSize = "md",
  square = false,
) {
  return cn(base, variants[variant], square ? squareSizes[size] : sizes[size], inactive);
}

/** A small turning mark. Only ever used inside a button. Appears after 200 ms. */
export function Spinner({ className }: { className?: string }) {
  return (
    <svg
      className={cn("kv-spinner size-4", className)}
      viewBox="0 0 16 16"
      aria-hidden="true"
      focusable="false"
    >
      <circle
        cx="8"
        cy="8"
        r="6"
        fill="none"
        stroke="currentColor"
        strokeOpacity="0.3"
        strokeWidth="2"
      />
      <path
        d="M8 2a6 6 0 0 1 6 6"
        fill="none"
        stroke="currentColor"
        strokeWidth="2"
        strokeLinecap="round"
      />
    </svg>
  );
}

/**
 * Radix triggers used with `asChild` (menus, selects) open on pointer down and on key down,
 * not on click. An inert button must not pass those handlers on, or it still opens.
 */
export function withoutOpeners<P extends { onPointerDown?: unknown; onKeyDown?: unknown }>(
  props: P,
): Omit<P, "onPointerDown" | "onKeyDown"> {
  const { onPointerDown: _onPointerDown, onKeyDown: _onKeyDown, ...kept } = props;
  return kept;
}

export function Button({
  variant = "secondary",
  size = "md",
  busy = false,
  disabled = false,
  disabledReason,
  icon,
  square = false,
  className,
  children,
  onClick,
  type = "button",
  ref,
  ...rest
}: ButtonProps) {
  const reasonId = useId();
  const inert = disabled || busy;
  const handleClick = (event: MouseEvent<HTMLButtonElement>) => {
    if (inert) {
      event.preventDefault();
      return;
    }
    onClick?.(event);
  };
  const reason = disabled && disabledReason ? disabledReason : undefined;
  const describedBy =
    [rest["aria-describedby"], reason ? reasonId : undefined].filter(Boolean).join(" ") ||
    undefined;
  const passed = inert ? withoutOpeners(rest) : rest;
  const button = (
    <button
      {...passed}
      ref={ref}
      type={type}
      className={cn(buttonClass(variant, size, square), className)}
      aria-disabled={inert || undefined}
      aria-busy={busy || undefined}
      aria-describedby={describedBy}
      onClick={handleClick}
    >
      {busy ? <Spinner /> : icon}
      {children}
    </button>
  );
  if (!reason) return button;
  // The reason is a sibling, not a child, so it describes the button without joining its name.
  return (
    <>
      <Tooltip content={reason}>{button}</Tooltip>
      <span id={reasonId} className="sr-only">
        {reason}
      </span>
    </>
  );
}

export interface IconButtonProps extends Omit<ButtonProps, "children" | "icon"> {
  /** The accessible name, also shown as a tooltip. */
  label: string;
  children: ReactNode;
  /** Hide the tooltip, for the few icons that stand alone (close, search, send). */
  noTooltip?: boolean;
}

/** A square button that holds only an icon. Its label is the tooltip and the accessible name. */
export function IconButton({
  label,
  children,
  noTooltip,
  variant = "text",
  className,
  ...rest
}: IconButtonProps) {
  const button = (
    <Button aria-label={label} variant={variant} square className={className} {...rest}>
      {children}
    </Button>
  );
  if (noTooltip || (rest.disabled && rest.disabledReason)) return button;
  return <Tooltip content={label}>{button}</Tooltip>;
}
