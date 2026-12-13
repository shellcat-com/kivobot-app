import type { Bot } from "@kivobot/contracts";
import { ContextMenu, formatShortcut } from "@kivobot/ui";
import {
  cloneElement,
  Fragment,
  isValidElement,
  type KeyboardEvent,
  type MouseEvent,
  type PointerEvent,
  type ReactElement,
  type ReactNode,
  useEffect,
  useId,
  useRef,
  useState,
} from "react";
import { t } from "../../copy/en";
import { useWidthClass } from "../shell/layout";
import { rosterPointer } from "../shell/rosterHold";
import { useSlot } from "../shell/slots";
import { runItem } from "./actions";
import { CopyMenu } from "./CopyMenu";
import { ITEM_SHORTCUTS, type MenuEntry, menuGroups } from "./items";
import { type CUSTOM_ICON, ITEM_ICONS, itemLabel, SUBMENU_ICONS, submenuLabel } from "./labels";
import { useMarkWords } from "./RowMark";
import { SnoozePicker } from "./SnoozePicker";
import { focusRow, menusUi } from "./ui";
import { useIsWoken } from "./woken";

/** A long press opens the menu on a touch screen (DESIGN.md, responsive behaviour). */
export const LONG_PRESS_MS = 500;
const MOVE_SLOP_PX = 10;

const icon = (Icon: typeof CUSTOM_ICON) => (
  <Icon className="size-4" strokeWidth={1.5} aria-hidden="true" />
);

/** True for the keys that open a context menu: Shift+F10 and the Menu key. */
export function isMenuKey(event: Pick<KeyboardEvent, "key" | "shiftKey">): boolean {
  return (event.key === "F10" && event.shiftKey) || event.key === "ContextMenu";
}

/**
 * The bot menu around one roster row (the shell's `botMenu` slot). Right-click, Shift+F10,
 * or the Menu key opens it; on a touch screen a long press does. Below 840 px it is a bottom
 * sheet. The row also gets a description of its marks (Paused, Snoozed) for screen readers.
 */
export function BotMenu(props: { bot: Bot; children: ReactNode }) {
  const width = useWidthClass();
  const words = useMarkWords(props.bot);
  const describedBy = useId();
  const description = words ? (
    <span id={describedBy} hidden>
      {words}
    </span>
  ) : null;
  const extra = words ? { "aria-describedby": describedBy } : {};
  if (width === "narrow") {
    return (
      <>
        <SheetTrigger bot={props.bot} extra={extra}>
          {props.children}
        </SheetTrigger>
        {description}
      </>
    );
  }
  return (
    <>
      <DesktopMenu bot={props.bot} extra={extra}>
        {props.children}
      </DesktopMenu>
      {description}
    </>
  );
}

function DesktopMenu(props: { bot: Bot; extra: object; children: ReactNode }) {
  const { bot } = props;
  const [open, setOpen] = useState(false);
  // A menu that goes away while open (its row unmounted) must not leave the page inert.
  useEffect(() => () => document.getElementById("root")?.removeAttribute("inert"), []);
  const byKeyboard = useRef(false);
  const content = useRef<HTMLDivElement>(null);

  const onKeyDown = (event: KeyboardEvent<HTMLElement>) => {
    if (!isMenuKey(event)) return;
    event.preventDefault();
    byKeyboard.current = true;
    // The menu opens where the row is, as if it were right-clicked there.
    const rect = event.currentTarget.getBoundingClientRect();
    event.currentTarget.dispatchEvent(
      new globalThis.MouseEvent("contextmenu", {
        bubbles: true,
        cancelable: true,
        clientX: rect.left + rect.width / 4,
        clientY: rect.bottom,
      }),
    );
  };

  return (
    <ContextMenu.Root
      onOpenChange={(next) => {
        setOpen(next);
        // The open menu hides the page behind it with aria-hidden. Inert as well, so nothing
        // hidden can take focus (axe aria-hidden-focus). Cleared before focus goes back.
        document.getElementById("root")?.toggleAttribute("inert", next);
        if (next && byKeyboard.current) {
          // Opened from the keyboard: focus lands on the first item.
          requestAnimationFrame(() =>
            content.current?.querySelector<HTMLElement>('[role="menuitem"]')?.focus(),
          );
        }
        if (!next) {
          byKeyboard.current = false;
          // The menu can close with the pointer over the chat, and the roster never saw it
          // leave. Let the roster's order go; a pointer still over it holds it again.
          rosterPointer(false);
        }
      }}
    >
      <ContextMenu.Trigger asChild onKeyDown={onKeyDown} {...props.extra}>
        {props.children}
      </ContextMenu.Trigger>
      <ContextMenu.Content
        ref={content}
        data-testid="bot-menu"
        aria-label={t("menus.label", { name: bot.name })}
        collisionPadding={8}
        onCloseAutoFocus={(event) => {
          // Back to the row, wherever it sits now.
          event.preventDefault();
          focusRow(bot.id);
        }}
      >
        {open ? <DesktopItems bot={bot} /> : null}
      </ContextMenu.Content>
    </ContextMenu.Root>
  );
}

function DesktopItems({ bot }: { bot: Bot }) {
  const hasPanel = useSlot("panel") !== undefined;
  const woken = useIsWoken(bot.id);
  const [now] = useState(() => new Date());
  const groups = menuGroups(bot, { hasPanel });
  return (
    <>
      {groups.map((group, index) => (
        <Fragment key={group.map((e) => e.id).join(",")}>
          {index > 0 ? <ContextMenu.Separator /> : null}
          <ContextMenu.Group>
            {group.map((entry) => (
              <DesktopEntry key={entry.id} bot={bot} entry={entry} now={now} woken={woken} />
            ))}
          </ContextMenu.Group>
        </Fragment>
      ))}
    </>
  );
}

function DesktopEntry(props: { bot: Bot; entry: MenuEntry; now: Date; woken: boolean }) {
  const { bot, entry, now } = props;
  if (entry.kind === "item") {
    const shortcut = ITEM_SHORTCUTS[entry.id];
    return (
      <ContextMenu.Item
        data-testid={`bot-menu-${entry.id}`}
        icon={icon(ITEM_ICONS[entry.id])}
        danger={entry.id === "delete"}
        shortcut={shortcut ? formatShortcut(shortcut) : undefined}
        onSelect={() => runItem(bot, entry.id)}
      >
        {itemLabel(entry.id)}
      </ContextMenu.Item>
    );
  }
  return (
    <ContextMenu.Sub>
      <ContextMenu.SubTrigger
        data-testid={`bot-menu-${entry.id}`}
        icon={icon(SUBMENU_ICONS[entry.id])}
      >
        {submenuLabel(entry.id, props.woken)}
      </ContextMenu.SubTrigger>
      <ContextMenu.SubContent
        data-testid={`bot-menu-${entry.id}-sub`}
        collisionPadding={8}
        aria-label={submenuLabel(entry.id, props.woken)}
      >
        {entry.id === "snooze" ? <SnoozePicker bot={bot} now={now} /> : <CopyMenu bot={bot} />}
      </ContextMenu.SubContent>
    </ContextMenu.Sub>
  );
}

/**
 * Below 840 px: right-click, a long press, Shift+F10, or the Menu key opens the bottom
 * sheet. After a long press the tap that ends it does not also open the chat.
 */
function SheetTrigger(props: { bot: Bot; extra: object; children: ReactNode }) {
  const press = useRef<{ x: number; y: number; timer: ReturnType<typeof setTimeout> } | null>(null);
  const swallowClick = useRef(false);
  const open = () => menusUi().openSheet(props.bot.id);
  const cancel = () => {
    if (press.current) clearTimeout(press.current.timer);
    press.current = null;
  };
  const handlers = {
    onContextMenu: (event: MouseEvent) => {
      event.preventDefault();
      open();
    },
    onKeyDown: (event: KeyboardEvent) => {
      if (!isMenuKey(event)) return;
      event.preventDefault();
      open();
    },
    onPointerDown: (event: PointerEvent) => {
      // A new press starts clean. If the click after a long press never came (the finger
      // slid off the row), the next tap must not be swallowed in its place.
      swallowClick.current = false;
      if (event.pointerType === "mouse") return;
      cancel();
      const { clientX: x, clientY: y } = event;
      press.current = {
        x,
        y,
        timer: setTimeout(() => {
          press.current = null;
          swallowClick.current = true;
          open();
        }, LONG_PRESS_MS),
      };
    },
    onPointerMove: (event: PointerEvent) => {
      const p = press.current;
      if (p && Math.hypot(event.clientX - p.x, event.clientY - p.y) > MOVE_SLOP_PX) cancel();
    },
    onPointerUp: cancel,
    onPointerCancel: cancel,
    onClickCapture: (event: MouseEvent) => {
      if (!swallowClick.current) return;
      swallowClick.current = false;
      event.preventDefault();
      event.stopPropagation();
    },
  };
  if (!isValidElement(props.children)) return props.children;
  const child = props.children as ReactElement<Record<string, unknown>>;
  return cloneElement(child, { ...props.extra, ...merge(child.props, handlers) });
}

/** Runs the child's own handler first, then ours. */
function merge(
  own: Record<string, unknown>,
  ours: Record<string, (event: never) => void>,
): Record<string, unknown> {
  const out: Record<string, unknown> = {};
  for (const [name, handler] of Object.entries(ours)) {
    const theirs = own[name];
    out[name] =
      typeof theirs === "function"
        ? (event: never) => {
            (theirs as (e: never) => void)(event);
            handler(event);
          }
        : handler;
  }
  return out;
}
