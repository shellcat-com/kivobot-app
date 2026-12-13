import { Tooltip as T } from "radix-ui";
import { type ReactElement, type ReactNode, useRef, useState } from "react";
import { cn } from "../cn.ts";

export interface TooltipProps {
  /** What the tooltip says. */
  content: ReactNode;
  /** The control it describes. Must accept a ref and focus. */
  children: ReactElement;
  side?: "top" | "right" | "bottom" | "left";
  /** Open state, for galleries and tests. */
  open?: boolean;
  delayDuration?: number;
}

export const tooltipContentClass =
  "kv-pop z-50 max-w-72 rounded-control bg-fg px-2 py-1 text-caption text-bg shadow-1";

/**
 * A short label shown on hover and on keyboard focus. Works without an outer provider.
 *
 * Once its control is pressed it stays shut until the pointer leaves the control or focus
 * moves off it. A press often opens a dialog or menu, and a tooltip left open under it would
 * take the first Esc meant for that dialog.
 *
 * The label is rendered only while the tooltip is open. Radix would keep a closed label on
 * the page until its enter animation ends when it closes before that animation's first
 * frame. A closed label still listens for Esc, so it would take the one meant for the dialog.
 */
export function Tooltip({
  content,
  children,
  side = "top",
  open,
  delayDuration = 400,
}: TooltipProps) {
  const [shown, setShown] = useState(false);
  const pressed = useRef(false);
  const release = () => {
    pressed.current = false;
  };
  const isOpen = open ?? shown;
  return (
    <T.Provider delayDuration={delayDuration} skipDelayDuration={200}>
      <T.Root
        open={isOpen}
        onOpenChange={(next) => {
          if (next && pressed.current) return;
          setShown(next);
        }}
      >
        <T.Trigger
          asChild
          onPointerDown={() => {
            pressed.current = true;
            setShown(false);
          }}
          onKeyDown={(event) => {
            if (event.key !== "Enter" && event.key !== " ") return;
            pressed.current = true;
            setShown(false);
          }}
          onPointerLeave={release}
          onBlur={release}
        >
          {children}
        </T.Trigger>
        {isOpen ? (
          <T.Portal>
            <T.Content side={side} sideOffset={6} className={cn(tooltipContentClass)}>
              {content}
            </T.Content>
          </T.Portal>
        ) : null}
      </T.Root>
    </T.Provider>
  );
}
