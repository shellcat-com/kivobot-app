import { cn } from "@kivobot/ui";

function initials(name: string): string {
  const parts = name.trim().split(/\s+/).filter(Boolean);
  const first = parts[0]?.[0] ?? "?";
  const last = parts.length > 1 ? (parts.at(-1)?.[0] ?? "") : "";
  return (first + last).toUpperCase();
}

/**
 * The user's own mark: a small paper card with their initials and its top right corner folded
 * over, the flap in the accent colour. The same fold as the bots and the Settings rail, so the
 * person reads as part of the team without looking like one of the bots.
 */
export function YouAvatar(props: { name: string; size?: 28 | 32; className?: string }) {
  const size = props.size ?? 28;
  return (
    <span
      aria-hidden="true"
      data-testid="you-avatar"
      className={cn(
        "relative inline-flex shrink-0 items-center justify-center overflow-hidden rounded-control bg-(--card) font-semibold text-caption text-fg shadow-(--card-edge) select-none",
        size === 32 ? "size-8" : "size-7",
        "after:pointer-events-none after:absolute after:top-0 after:right-0 after:size-2.5 after:rounded-bl-[3px] after:bg-[linear-gradient(225deg,var(--avatar-ring,var(--surface-1))_50%,var(--accent)_50%)] after:content-['']",
        props.className,
      )}
    >
      {initials(props.name)}
    </span>
  );
}
