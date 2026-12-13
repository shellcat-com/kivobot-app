import { cn } from "@kivobot/ui";
import { type KeyboardEvent, type PointerEvent, useEffect, useRef, useState } from "react";
import { t } from "../../copy/en";
import { setSidebarCollapsedKeepingFocus } from "./SidebarRail";
import {
  clampSidebarWidth,
  dragResult,
  SIDEBAR_DEFAULT,
  SIDEBAR_MIN,
  separatorKey,
} from "./sidebarPrefs";
import { shell } from "./store";

interface Drag {
  pointerId: number;
  startX: number;
  startWidth: number;
  /** The width the pointer asks for, before the clamp. */
  wanted: number;
  /** The widest the roster may be, as of the last pointer move. */
  max: number;
  /** The pending animation frame that shows `wanted`, or 0. */
  frame: number;
}

const rosterAside = () => document.querySelector<HTMLElement>('[data-testid="roster-aside"]');

/** Sets the roster's width on the aside straight away, without a React render. */
function showWidth(aside: HTMLElement | null, width: number): void {
  aside?.style.setProperty("--roster-width", `${width}px`);
}

/** No text selection and the resize cursor over the whole page while the edge moves. */
function pageWhileDragging(on: boolean): void {
  const style = document.documentElement.style;
  style.userSelect = on ? "none" : "";
  style.cursor = on ? "col-resize" : "";
}

/** Takes the drag's marks off the page and drops its pending frame. */
function clearDrag(drag: Drag): void {
  if (drag.frame) cancelAnimationFrame(drag.frame);
  drag.frame = 0;
  rosterAside()?.removeAttribute("data-dragging");
  pageWhileDragging(false);
}

/**
 * The drag edge on the right of the full roster (T48). An 8 px hit area over the roster's
 * border: drag it to set the width, double-click it to reset, or focus it and use the arrow
 * keys. Letting go of a drag below 180 px folds the roster to the rail and keeps the last
 * width for the next expand.
 */
export function SidebarResizer(props: {
  /** The width the roster shows now. */
  width: number;
  /** The widest the roster may be now, so the chat keeps 480 px. */
  max: number;
}) {
  const drag = useRef<Drag | null>(null);
  // While dragging, the width shown and announced. Null when not dragging.
  const [live, setLive] = useState<number | null>(null);

  // The edge can leave mid-drag, such as when the window gets too narrow for the roster. The
  // drag then ends as a cancel, so the page gets its cursor and text selection back.
  useEffect(
    () => () => {
      const d = drag.current;
      drag.current = null;
      if (!d) return;
      clearDrag(d);
      showWidth(rosterAside(), d.startWidth);
    },
    [],
  );

  const end = (commit: boolean) => {
    const d = drag.current;
    if (!d) return;
    drag.current = null;
    clearDrag(d);
    setLive(null);
    const el = rosterAside();
    // A press with no move changes nothing, so a click never saves a width.
    const moved = d.wanted !== d.startWidth;
    const result = commit && moved ? dragResult(d.wanted, props.max) : null;
    if (result === null) {
      showWidth(el, d.startWidth);
      return;
    }
    if ("fold" in result) {
      // The stored width stays as it was, for the next expand.
      showWidth(el, d.startWidth);
      setSidebarCollapsedKeepingFocus(true);
      return;
    }
    showWidth(el, result.width);
    shell().setSidebarWidth(result.width);
  };

  const onPointerDown = (event: PointerEvent<HTMLDivElement>) => {
    if (event.button !== 0 || !event.isPrimary || drag.current) return;
    event.preventDefault();
    event.currentTarget.setPointerCapture(event.pointerId);
    drag.current = {
      pointerId: event.pointerId,
      startX: event.clientX,
      startWidth: props.width,
      wanted: props.width,
      max: props.max,
      frame: 0,
    };
    rosterAside()?.setAttribute("data-dragging", "true");
    pageWhileDragging(true);
  };

  const onPointerMove = (event: PointerEvent<HTMLDivElement>) => {
    const d = drag.current;
    if (!d || d.pointerId !== event.pointerId) return;
    d.wanted = d.startWidth + (event.clientX - d.startX);
    d.max = props.max;
    // One width change per frame, however many moves come in between.
    if (d.frame) return;
    d.frame = requestAnimationFrame(() => {
      d.frame = 0;
      if (drag.current !== d) return;
      const shown = clampSidebarWidth(d.wanted, d.max);
      showWidth(rosterAside(), shown);
      setLive(shown);
    });
  };

  const onKeyDown = (event: KeyboardEvent<HTMLDivElement>) => {
    // Keys with Cmd, Ctrl, or Alt belong to the browser and the app's shortcuts.
    if (event.metaKey || event.ctrlKey || event.altKey || drag.current) return;
    const next = separatorKey(event.key, event.shiftKey, props.width, props.max);
    if (next === null) return;
    event.preventDefault();
    shell().setSidebarWidth(next);
  };

  const now = live ?? props.width;
  return (
    // A focusable separator is an interactive widget (WAI-ARIA window splitter).
    // biome-ignore lint/a11y/useSemanticElements: an <hr> cannot take focus or a drag.
    <div
      role="separator"
      tabIndex={0}
      aria-orientation="vertical"
      aria-label={t("shell.resizeSidebar")}
      aria-valuemin={SIDEBAR_MIN}
      aria-valuemax={props.max}
      aria-valuenow={now}
      aria-valuetext={t("shell.sidebarWidthValue", { n: now })}
      data-testid="sidebar-resizer"
      data-dragging={live !== null ? "true" : undefined}
      onPointerDown={onPointerDown}
      onPointerMove={onPointerMove}
      onPointerUp={(event) => {
        if (drag.current?.pointerId === event.pointerId) end(true);
      }}
      onPointerCancel={(event) => {
        if (drag.current?.pointerId === event.pointerId) end(false);
      }}
      // Letting go ends the drag before the capture goes. A capture lost any other way, such
      // as to another window, is a cancel.
      onLostPointerCapture={(event) => {
        if (drag.current?.pointerId === event.pointerId) end(false);
      }}
      onDoubleClick={() => shell().setSidebarWidth(SIDEBAR_DEFAULT)}
      onKeyDown={onKeyDown}
      className={cn(
        // The hit area sits over the roster's 1 px border, 4 px on each side of it. The shell
        // puts the edge at the left of main, out of the layout, so no column changes width.
        "absolute inset-y-0 -left-[4.5px] z-10 w-2 cursor-col-resize touch-none focus-visible:outline-offset-0",
        "after:absolute after:inset-y-0 after:left-1/2 after:w-px after:-translate-x-1/2 after:bg-transparent",
        "hover:after:bg-accent focus-visible:after:bg-accent data-dragging:after:bg-accent",
      )}
    />
  );
}
