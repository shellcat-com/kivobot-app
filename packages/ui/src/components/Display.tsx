import { Avatar as A, ScrollArea as SA } from "radix-ui";
import type { HTMLAttributes, ReactNode } from "react";
import { cn } from "../cn.ts";

// ---------- StatusDot ----------

export type StatusTone = "neutral" | "success" | "warning" | "danger";

// Each tone has its own shape as well as its own colour: a ring, a dot, a diamond, a square.
const dotFill: Record<StatusTone, string> = {
  neutral: "rounded-full border border-muted bg-transparent",
  success: "rounded-full bg-success",
  warning: "rotate-45 bg-warning",
  danger: "bg-danger",
};

export interface StatusDotProps {
  tone?: StatusTone;
  /** The state in words. Always present for screen readers. */
  label: string;
  /** Show the words beside the dot. Off only where the words already show nearby. */
  showLabel?: boolean;
  className?: string;
}

/**
 * A small state mark. It never stands on colour alone: success is a dot, warning a diamond,
 * danger a square, and neutral a ring. The words are always there for screen readers.
 */
export function StatusDot({
  tone = "neutral",
  label,
  showLabel = true,
  className,
}: StatusDotProps) {
  return (
    <span
      className={cn("inline-flex items-center gap-1.5 text-small text-muted", className)}
      data-tone={tone}
    >
      <span aria-hidden="true" className={cn("inline-block size-2 shrink-0", dotFill[tone])} />
      <span className={showLabel ? undefined : "sr-only"}>{label}</span>
    </span>
  );
}

// ---------- Card ----------

export interface CardProps extends Omit<HTMLAttributes<HTMLElement>, "title"> {
  title?: ReactNode;
  /** At most three buttons, at the bottom. */
  actions?: ReactNode;
  /** A pending card that needs the user gets a warning edge. */
  tone?: "default" | "needs-you";
}

/** A question for the user or a unit of work. Title, the exact detail, and its actions. */
export function Card({
  title,
  actions,
  tone = "default",
  className,
  children,
  ...rest
}: CardProps) {
  return (
    <section
      className={cn(
        "flex flex-col gap-2 rounded-card bg-surface-2 p-3 text-body text-fg",
        tone === "needs-you" && "border-l-4 border-warning",
        className,
      )}
      {...rest}
    >
      {title ? <h3 className="text-body font-semibold">{title}</h3> : null}
      {children ? <div className="text-small text-muted">{children}</div> : null}
      {actions ? <div className="flex flex-wrap gap-2 pt-1">{actions}</div> : null}
    </section>
  );
}

// ---------- Badge ----------

export interface BadgeProps {
  children: ReactNode;
  /** A state mark before the words. */
  tone?: StatusTone;
  className?: string;
}

/** A short label: a count, a tag, a model tag such as Free or Local. One line. */
export function Badge({ children, tone, className }: BadgeProps) {
  return (
    <span
      className={cn(
        "inline-flex h-5 items-center gap-1.5 whitespace-nowrap rounded-full bg-surface-3 px-2 text-caption font-medium text-fg tabular-nums",
        className,
      )}
    >
      {tone ? (
        <span aria-hidden="true" className={cn("inline-block size-1.5 shrink-0", dotFill[tone])} />
      ) : null}
      {children}
    </span>
  );
}

// ---------- Kbd ----------

export type Platform = "mac" | "other";

export function detectPlatform(): Platform {
  const nav = globalThis.navigator as
    | (Navigator & { userAgentData?: { platform?: string } })
    | undefined;
  const name = nav?.userAgentData?.platform ?? nav?.platform ?? "";
  return /mac|iphone|ipad/i.test(name) ? "mac" : "other";
}

const MAC_KEYS: Record<string, string> = {
  mod: "⌘",
  cmd: "⌘",
  shift: "⇧",
  alt: "⌥",
  option: "⌥",
  ctrl: "⌃",
  enter: "↩",
  esc: "Esc",
};
const OTHER_KEYS: Record<string, string> = {
  mod: "Ctrl",
  cmd: "Ctrl",
  shift: "Shift",
  alt: "Alt",
  option: "Alt",
  ctrl: "Ctrl",
  enter: "Enter",
  esc: "Esc",
};

/** "mod+shift+j" printed the way each system prints it: ⌘⇧J on a Mac, Ctrl+Shift+J elsewhere. */
export function formatShortcut(keys: string, platform: Platform = detectPlatform()): string {
  const table = platform === "mac" ? MAC_KEYS : OTHER_KEYS;
  const parts = keys
    .split("+")
    .map((k) => k.trim())
    .filter(Boolean)
    .map((k) => table[k.toLowerCase()] ?? (k.length === 1 ? k.toUpperCase() : k));
  return parts.join(platform === "mac" ? "" : "+");
}

export interface KbdProps {
  /** Either printed text, or `keys` such as "mod+k". */
  children?: ReactNode;
  keys?: string;
  platform?: Platform;
  className?: string;
}

/** A key or shortcut. */
export function Kbd({ children, keys, platform, className }: KbdProps) {
  return (
    <kbd
      className={cn(
        "inline-flex h-5 min-w-5 items-center justify-center rounded-control border border-border bg-surface-2 px-1 font-ui text-caption text-muted",
        className,
      )}
    >
      {keys ? formatShortcut(keys, platform) : children}
    </kbd>
  );
}

// ---------- Skeleton ----------

/** A placeholder in the shape of the content. It stays invisible for the first 200 ms. */
export function Skeleton({ className, ...rest }: HTMLAttributes<HTMLDivElement>) {
  return (
    <div
      aria-hidden="true"
      className={cn("kv-skeleton rounded-control bg-surface-3", className)}
      {...rest}
    />
  );
}

// ---------- ScrollArea ----------

export interface ScrollAreaProps {
  children: ReactNode;
  className?: string;
  /**
   * Accessible name. The viewport always takes focus so the arrow keys can scroll it, and a
   * focusable region needs a name. Pass a specific one where you can.
   */
  label?: string;
}

/** A scrolling pane. The scroll bar has its own space, so content does not shift. */
export function ScrollArea({ children, className, label = "Scrollable area" }: ScrollAreaProps) {
  return (
    <SA.Root type="auto" className={cn("relative overflow-hidden", className)}>
      <SA.Viewport
        // Radix wraps the content in a table-display box, which grows as wide as its longest
        // line and makes the pane scroll sideways. A block box keeps the content at the pane's
        // width, so long lines truncate or wrap.
        className="size-full rounded-[inherit] pr-3 [&>div]:block!"
        tabIndex={0}
        aria-label={label}
        role="region"
      >
        {children}
      </SA.Viewport>
      <SA.Scrollbar orientation="vertical" className="flex w-2.5 touch-none select-none p-0.5">
        <SA.Thumb className="relative flex-1 rounded-full bg-border-control" />
      </SA.Scrollbar>
    </SA.Root>
  );
}

// ---------- Avatar (a person or app tile) ----------

export interface AvatarProps {
  /** Used for the initials and the accessible name. */
  name: string;
  src?: string;
  size?: 24 | 32 | 40;
  className?: string;
}

function initials(name: string): string {
  const parts = name.trim().split(/\s+/).filter(Boolean);
  const first = parts[0]?.[0] ?? "?";
  const second = parts.length > 1 ? (parts[parts.length - 1]?.[0] ?? "") : "";
  return (first + second).toUpperCase();
}

const avatarSize: Record<number, string> = {
  24: "size-6 text-caption",
  32: "size-8 text-caption",
  40: "size-10 text-body",
};

/** A round avatar for the user, with initials when there is no picture. */
export function Avatar({ name, src, size = 32, className }: AvatarProps) {
  return (
    <A.Root
      className={cn(
        "inline-flex shrink-0 items-center justify-center overflow-hidden rounded-full bg-surface-3 font-medium text-fg select-none",
        avatarSize[size],
        className,
      )}
      role="img"
      aria-label={name}
    >
      {src ? <A.Image src={src} alt="" className="size-full object-cover" /> : null}
      <A.Fallback aria-hidden="true">{initials(name)}</A.Fallback>
    </A.Root>
  );
}
