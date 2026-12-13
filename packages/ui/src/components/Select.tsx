import { Check, ChevronsUpDown } from "lucide-react";
import { Select as S } from "radix-ui";
import { useRef } from "react";
import { cn } from "../cn.ts";

export interface SelectOption {
  value: string;
  label: string;
  disabled?: boolean;
}

export interface SelectProps {
  options: SelectOption[];
  value?: string;
  defaultValue?: string;
  onValueChange?: (value: string) => void;
  placeholder?: string;
  /** Accessible name when no visible label points at the select. */
  "aria-label"?: string;
  id?: string;
  disabled?: boolean;
  open?: boolean;
  onOpenChange?: (open: boolean) => void;
  className?: string;
}

const MOVE_KEYS = new Set(["ArrowDown", "ArrowUp", "Home", "End"]);
const QUEUED_KEYS = new Set([...MOVE_KEYS, "Enter", " "]);

/**
 * Moves focus in an open list for an arrow, Home, or End. Returns false for any other key.
 * Radix moves focus for these keys in a timeout, so an Enter typed straight after an arrow
 * picked the option the arrow left. Moving at once keeps every key in order.
 */
export function moveInList(list: HTMLElement, key: string): boolean {
  if (!MOVE_KEYS.has(key)) return false;
  const all = [...list.querySelectorAll<HTMLElement>('[role="option"]')].filter(
    (el) => !el.hasAttribute("data-disabled"),
  );
  const at = all.indexOf(document.activeElement as HTMLElement);
  const next =
    key === "Home"
      ? 0
      : key === "End"
        ? all.length - 1
        : Math.min(all.length - 1, Math.max(0, at + (key === "ArrowDown" ? 1 : -1)));
  all[next]?.focus();
  return true;
}

/**
 * Plays keys that reached the trigger while the list was opening, once focus is in the list.
 * Enter and Space go to the focused option, which picks it. The queue is emptied.
 */
function replayKeys(list: HTMLElement, queue: string[]) {
  for (const key of queue.splice(0)) {
    if (moveInList(list, key)) continue;
    document.activeElement?.dispatchEvent(new KeyboardEvent("keydown", { key, bubbles: true }));
  }
}

/**
 * A list of choices. Arrow keys move, typing jumps, Enter picks, Esc closes. Keys typed in one
 * go ("Enter, Down, Enter") are taken in order: arrows move focus at once, and keys that reach
 * the trigger before focus is in the list are played once it is.
 */
export function Select({
  options,
  value,
  defaultValue,
  onValueChange,
  placeholder,
  id,
  disabled,
  open,
  onOpenChange,
  className,
  ...aria
}: SelectProps) {
  const queue = useRef<string[]>([]);
  return (
    <S.Root
      value={value}
      defaultValue={defaultValue}
      onValueChange={onValueChange}
      disabled={disabled}
      open={open}
      onOpenChange={(next) => {
        queue.current = [];
        onOpenChange?.(next);
      }}
    >
      <S.Trigger
        id={id}
        aria-label={aria["aria-label"]}
        onKeyDown={(event) => {
          // Open, but focus has not moved into the list yet.
          if (event.currentTarget.getAttribute("data-state") !== "open") return;
          if (!QUEUED_KEYS.has(event.key)) return;
          event.preventDefault();
          queue.current.push(event.key);
        }}
        className={cn(
          "inline-flex h-(--control-height) min-w-40 items-center justify-between gap-2 rounded-control border border-border-control bg-(--field) pr-2 pl-3 text-left font-ui text-body text-fg shadow-[0_1px_1px_var(--shadow-color)] hover:bg-surface-3 data-disabled:cursor-not-allowed data-disabled:opacity-50 data-placeholder:text-faint data-[state=open]:bg-surface-3 [&>span:first-child]:truncate",
          className,
        )}
      >
        <S.Value placeholder={placeholder} />
        <S.Icon className="shrink-0 text-muted">
          <ChevronsUpDown className="size-3.5" strokeWidth={1.75} aria-hidden="true" />
        </S.Icon>
      </S.Trigger>
      <S.Portal>
        <S.Content
          position="popper"
          sideOffset={4}
          onFocus={(event) => {
            if (queue.current.length === 0) return;
            if (event.target.getAttribute("role") !== "option") return;
            replayKeys(event.currentTarget, queue.current);
          }}
          onKeyDown={(event) => {
            if (event.altKey || event.metaKey || event.ctrlKey) return;
            if (moveInList(event.currentTarget, event.key)) event.preventDefault();
          }}
          className="kv-pop z-50 max-h-(--radix-select-content-available-height) min-w-(--radix-select-trigger-width) overflow-hidden rounded-card bg-surface-1 p-1 shadow-1"
        >
          <S.Viewport>
            {options.map((option) => (
              <S.Item
                key={option.value}
                value={option.value}
                disabled={option.disabled}
                className="relative flex h-(--menu-row-height) cursor-default select-none items-center rounded-control pr-8 pl-2 font-ui text-body text-fg focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-accent data-disabled:opacity-50 data-highlighted:bg-surface-3"
              >
                <S.ItemText>{option.label}</S.ItemText>
                <S.ItemIndicator className="absolute right-2 inline-flex text-fg">
                  <Check className="size-4" strokeWidth={1.5} aria-hidden="true" />
                </S.ItemIndicator>
              </S.Item>
            ))}
          </S.Viewport>
        </S.Content>
      </S.Portal>
    </S.Root>
  );
}
