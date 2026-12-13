import { Tabs as T } from "radix-ui";
import type { ComponentProps } from "react";
import { cn } from "../cn.ts";

function List({ className, ...rest }: ComponentProps<typeof T.List>) {
  return <T.List className={cn("flex gap-1 border-b border-border", className)} {...rest} />;
}

const triggerBase =
  "relative -mb-px inline-flex rounded-t-control border-b-2 border-transparent font-ui font-medium text-muted hover:text-fg data-disabled:opacity-50 data-[state=active]:border-fg data-[state=active]:text-fg";

// `cn` only joins classes, so each shape is whole rather than overridden from outside.
const triggerShapes = {
  /** One line: the label, then anything after it. */
  normal: "h-(--control-height) items-center px-3 text-body",
  /** The same, closer together, for four tabs in a side panel. */
  tight: "h-(--control-height) items-center px-2 text-body",
  /** For narrow rows of tabs: the label on one line, a count under it. Never wraps a word. */
  stacked:
    "min-h-(--control-height) min-w-0 flex-col items-center justify-center gap-0.5 px-1 py-1 text-small whitespace-nowrap",
};

function Trigger({
  className,
  shape = "normal",
  ...rest
}: ComponentProps<typeof T.Trigger> & { shape?: keyof typeof triggerShapes }) {
  return <T.Trigger className={cn(triggerBase, triggerShapes[shape], className)} {...rest} />;
}

function Content({ className, ...rest }: ComponentProps<typeof T.Content>) {
  return <T.Content className={cn("pt-3", className)} {...rest} />;
}

/** Tabs. Left and Right move between tabs; Tab moves into the panel. */
export const Tabs = { Root: T.Root, List, Trigger, Content };
