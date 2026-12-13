import { ChevronRight } from "lucide-react";
import { ContextMenu as C, DropdownMenu as D } from "radix-ui";
import type { ComponentProps, ReactNode } from "react";
import { cn } from "../cn.ts";

// One look for both the dropdown menu and the right-click menu. DESIGN.md: at most twelve
// items in four groups, one submenu level, destructive items last and alone.

const contentClass =
  "kv-pop z-50 min-w-52 max-w-80 rounded-card bg-surface-1 p-1 font-ui text-body text-fg shadow-1";
const itemClass =
  "relative flex h-(--menu-row-height) cursor-default select-none items-center gap-2 rounded-control px-2 data-disabled:opacity-50 data-highlighted:bg-surface-3 focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-accent";
const dangerClass = "text-danger";
const separatorClass = "mx-1 my-1 h-px bg-border";
const labelClass = "px-2 pt-2 pb-1 text-caption font-medium text-muted";

export function MenuShortcut({ children }: { children: ReactNode }) {
  return (
    <span className="ml-auto pl-4 font-ui text-caption text-faint tabular-nums">{children}</span>
  );
}

type ItemExtras = { danger?: boolean; icon?: ReactNode; shortcut?: ReactNode };

function itemChildren(icon: ReactNode, children: ReactNode, shortcut: ReactNode) {
  return (
    <>
      {icon ? <span className="inline-flex size-4 text-muted">{icon}</span> : null}
      <span className="truncate">{children}</span>
      {shortcut ? <MenuShortcut>{shortcut}</MenuShortcut> : null}
    </>
  );
}

function Content({ className, ...rest }: ComponentProps<typeof D.Content>) {
  return (
    <D.Portal>
      <D.Content sideOffset={4} className={cn(contentClass, className)} {...rest} />
    </D.Portal>
  );
}

function Item({
  className,
  danger,
  icon,
  shortcut,
  children,
  ...rest
}: ComponentProps<typeof D.Item> & ItemExtras) {
  return (
    <D.Item className={cn(itemClass, danger && dangerClass, className)} {...rest}>
      {itemChildren(icon, children, shortcut)}
    </D.Item>
  );
}

function SubTrigger({
  className,
  icon,
  children,
  ...rest
}: ComponentProps<typeof D.SubTrigger> & { icon?: ReactNode }) {
  return (
    <D.SubTrigger className={cn(itemClass, "data-[state=open]:bg-surface-3", className)} {...rest}>
      {itemChildren(icon, children, null)}
      <ChevronRight className="ml-auto size-4 text-muted" strokeWidth={1.5} aria-hidden="true" />
    </D.SubTrigger>
  );
}

function SubContent({ className, ...rest }: ComponentProps<typeof D.SubContent>) {
  return (
    <D.Portal>
      <D.SubContent sideOffset={4} className={cn(contentClass, className)} {...rest} />
    </D.Portal>
  );
}

/** A dropdown menu. Arrow keys move, Enter picks, Esc closes, Right opens a submenu. */
export const Menu = {
  Root: D.Root,
  Trigger: D.Trigger,
  Content,
  Item,
  Group: D.Group,
  Label: ({ className, ...rest }: ComponentProps<typeof D.Label>) => (
    <D.Label className={cn(labelClass, className)} {...rest} />
  ),
  Separator: ({ className, ...rest }: ComponentProps<typeof D.Separator>) => (
    <D.Separator className={cn(separatorClass, className)} {...rest} />
  ),
  Sub: D.Sub,
  SubTrigger,
  SubContent,
  Shortcut: MenuShortcut,
};

function CContent({ className, ...rest }: ComponentProps<typeof C.Content>) {
  return (
    <C.Portal>
      <C.Content className={cn(contentClass, className)} {...rest} />
    </C.Portal>
  );
}

function CItem({
  className,
  danger,
  icon,
  shortcut,
  children,
  ...rest
}: ComponentProps<typeof C.Item> & ItemExtras) {
  return (
    <C.Item className={cn(itemClass, danger && dangerClass, className)} {...rest}>
      {itemChildren(icon, children, shortcut)}
    </C.Item>
  );
}

function CSubTrigger({
  className,
  icon,
  children,
  ...rest
}: ComponentProps<typeof C.SubTrigger> & { icon?: ReactNode }) {
  return (
    <C.SubTrigger className={cn(itemClass, "data-[state=open]:bg-surface-3", className)} {...rest}>
      {itemChildren(icon, children, null)}
      <ChevronRight className="ml-auto size-4 text-muted" strokeWidth={1.5} aria-hidden="true" />
    </C.SubTrigger>
  );
}

function CSubContent({ className, ...rest }: ComponentProps<typeof C.SubContent>) {
  return (
    <C.Portal>
      <C.SubContent className={cn(contentClass, className)} {...rest} />
    </C.Portal>
  );
}

/** The same menu, opened by right-click, a long press, or Shift+F10 on the trigger. */
export const ContextMenu = {
  Root: C.Root,
  Trigger: C.Trigger,
  Content: CContent,
  Item: CItem,
  Group: C.Group,
  Label: ({ className, ...rest }: ComponentProps<typeof C.Label>) => (
    <C.Label className={cn(labelClass, className)} {...rest} />
  ),
  Separator: ({ className, ...rest }: ComponentProps<typeof C.Separator>) => (
    <C.Separator className={cn(separatorClass, className)} {...rest} />
  ),
  Sub: C.Sub,
  SubTrigger: CSubTrigger,
  SubContent: CSubContent,
  Shortcut: MenuShortcut,
};
