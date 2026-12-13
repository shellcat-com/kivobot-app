import { cn } from "@kivobot/ui";
import {
  type ComponentProps,
  createContext,
  memo,
  type ReactNode,
  useContext,
  useMemo,
} from "react";
import { defaultRehypePlugins, Streamdown } from "streamdown";
import { t } from "../../../copy/en";
import {
  CALLOUT_KINDS,
  type CalloutKind,
  type HastElement as Element,
  replyBlocks,
  textOf,
} from "./blocks";
import { Callout } from "./Callout";
import { ChartBlock } from "./Chart";
import { CodeBlock } from "./CodeBlock";
import { CsvBlock } from "./CsvBlock";
import { TaskBox } from "./TaskList";
import { TABLE, TABLE_BOX, THEAD, TR, tdClass, thClass } from "./tableStyle";

// Markdown for bot messages. Streamdown repairs half-finished Markdown while a reply streams.
// Raw HTML is never rendered: the `raw` plugin is left out, so a tag shows as the text it is,
// and the sanitizer drops any link that is not http, https, or mailto. Such a link then
// shows as plain text. Images are not loaded; they show as a link to the address.

const SAFE_LINK = /^(https?:|mailto:)/i;
/** A note links to web pages only. */
const WEB_LINK = /^https?:/i;

type RehypePlugins = NonNullable<ComponentProps<typeof Streamdown>["rehypePlugins"]>;

/**
 * The sanitizer, then the reply step (note boxes, number columns, heading ids). Leaving out
 * `raw` keeps HTML as text; `harden` would add its own markup. The reply step runs after the
 * sanitizer, so the data attributes and ids it sets stay.
 */
const SANITIZE = [defaultRehypePlugins.sanitize].filter(Boolean);
const REHYPE = [...SANITIZE, [replyBlocks, {}]] as RehypePlugins;
const REHYPE_DOCUMENT = [...SANITIZE, [replyBlocks, { ids: true }]] as RehypePlugins;

function codeOf(pre: Element | undefined): { code: string; language: string | null } {
  const code = pre?.children.find(
    (c): c is Element => c.type === "element" && c.tagName === "code",
  );
  const classes = code?.properties?.className;
  const list = Array.isArray(classes) ? classes.map(String) : [];
  const language = list.find((c) => c.startsWith("language-"))?.slice("language-".length) ?? null;
  return { code: textOf(code?.children ?? []).replace(/\n$/, ""), language };
}

type El<K extends keyof React.JSX.IntrinsicElements> = React.JSX.IntrinsicElements[K] & {
  node?: Element;
  children?: ReactNode;
};

/** A link that opens in a new tab when its address passes `allowed`, else its text alone. */
function link(allowed: RegExp) {
  return ({ node: _n, href, children }: El<"a">) =>
    typeof href === "string" && allowed.test(href) ? (
      <a
        href={href}
        target="_blank"
        rel="noreferrer noopener"
        className="text-fg underline decoration-border-control underline-offset-2 hover:decoration-current"
      >
        {children}
      </a>
    ) : (
      <span data-inert-link="">{children}</span>
    );
}

function classesOf(node: Element | undefined): string[] {
  const value = node?.properties?.className;
  return Array.isArray(value) ? value.map(String) : typeof value === "string" ? [value] : [];
}

function calloutOf(node: Element | undefined): CalloutKind | null {
  const kind = node?.properties?.dataCallout;
  return typeof kind === "string" && (CALLOUT_KINDS as readonly string[]).includes(kind)
    ? (kind as CalloutKind)
    : null;
}

const numeric = (node: Element | undefined) => node?.properties?.dataNumeric === "true";

/** True while the reply streams, so a half-written chart shows no error yet. */
const Streaming = createContext(false);

/** A fenced block: a chart or a CSV table by its language (T52), else code. */
function Pre({ node }: El<"pre">) {
  const streaming = useContext(Streaming);
  const { code, language } = codeOf(node);
  if (language === "chart") return <ChartBlock code={code} streaming={streaming} />;
  if (language === "csv" && !streaming) return <CsvBlock code={code} />;
  return <CodeBlock code={code} language={language} />;
}

/** Extra space above a heading, on top of the gap between blocks; none at the very top. */
const BEFORE_H2 = "pt-[calc(var(--reply-gap-h2)-var(--reply-gap))] first:pt-0";
const BEFORE_H3 = "pt-[calc(var(--reply-gap-h3)-var(--reply-gap))] first:pt-0";

// Headings sit below the chat's own headings: h1 and h2 as h3, h3 as h4, h4 as h5.
const components = {
  p: ({ node: _n, ...p }: El<"p">) => <p {...p} />,
  h1: ({ node: _n, ...p }: El<"h1">) => (
    <h3 className={cn("text-title font-semibold", BEFORE_H2)} {...p} />
  ),
  h2: ({ node: _n, ...p }: El<"h2">) => (
    <h3 className={cn("text-section font-semibold", BEFORE_H2)} {...p} />
  ),
  h3: ({ node: _n, ...p }: El<"h3">) => (
    <h4 className={cn("text-body font-semibold", BEFORE_H3)} {...p} />
  ),
  h4: ({ node: _n, ...p }: El<"h4">) => <h5 className="text-body font-semibold" {...p} />,
  h5: ({ node: _n, ...p }: El<"h5">) => <h6 className="text-body font-semibold" {...p} />,
  h6: ({ node: _n, ...p }: El<"h6">) => <h6 className="text-body font-semibold" {...p} />,
  strong: ({ node: _n, ...p }: El<"strong">) => <strong className="font-semibold" {...p} />,
  ul: ({ node, className: _c, ...p }: El<"ul">) => (
    <ul
      className={cn(
        "flex flex-col gap-(--reply-list-gap) marker:text-muted [li>&]:mt-(--reply-list-gap)",
        classesOf(node).includes("contains-task-list")
          ? "list-none pl-0 [li>&]:pl-(--reply-list-indent)"
          : "list-disc pl-(--reply-list-indent)",
      )}
      {...p}
    />
  ),
  ol: ({ node: _n, className: _c, ...p }: El<"ol">) => (
    <ol
      className="flex list-decimal flex-col gap-(--reply-list-gap) pl-(--reply-list-indent) marker:text-muted [li>&]:mt-(--reply-list-gap)"
      {...p}
    />
  ),
  li: ({ node, className: _c, ...p }: El<"li">) =>
    classesOf(node).includes("task-list-item") ? (
      <li className="list-none" data-task="" {...p} />
    ) : (
      <li className="pl-1" {...p} />
    ),
  input: ({ node: _n, type, checked }: El<"input">) =>
    type === "checkbox" ? <TaskBox checked={checked === true} /> : null,
  blockquote: ({ node, ...p }: El<"blockquote">) => {
    const kind = calloutOf(node);
    if (kind) return <Callout kind={kind}>{p.children}</Callout>;
    return <blockquote className="border-border border-l-2 pl-3 text-muted" {...p} />;
  },
  hr: () => <hr className="border-border" />,
  a: link(SAFE_LINK),
  img: ({ node: _n, src, alt }: El<"img">) =>
    typeof src === "string" && SAFE_LINK.test(src) ? (
      <a
        href={src}
        target="_blank"
        rel="noreferrer noopener"
        className="underline underline-offset-2"
      >
        {alt || src}
      </a>
    ) : (
      <span>{alt ?? ""}</span>
    ),
  inlineCode: ({ node: _n, ...p }: El<"code">) => (
    <code
      className="rounded-control bg-surface-3 px-1 py-px font-code text-code [overflow-wrap:anywhere]"
      {...p}
    />
  ),
  code: ({ node: _n, ...p }: El<"code">) => (
    <code
      className="rounded-control bg-surface-3 px-1 py-px font-code text-code [overflow-wrap:anywhere]"
      {...p}
    />
  ),
  pre: Pre,
  // A wide table scrolls sideways inside its own box, which takes focus so the keyboard can
  // scroll it too.
  table: ({ node: _n, ...p }: El<"table">) => (
    <section
      aria-label={t("replies.table")}
      // biome-ignore lint/a11y/noNoninteractiveTabindex: a box that scrolls must be reachable by keyboard.
      tabIndex={0}
      data-testid="reply-table"
      className={TABLE_BOX}
    >
      <table className={TABLE} {...p} />
    </section>
  ),
  thead: ({ node: _n, ...p }: El<"thead">) => <thead className={THEAD} {...p} />,
  tbody: ({ node: _n, ...p }: El<"tbody">) => <tbody {...p} />,
  tr: ({ node: _n, ...p }: El<"tr">) => <tr className={TR} {...p} />,
  th: ({ node, ...p }: El<"th">) => <th className={thClass(numeric(node))} {...p} />,
  td: ({ node, ...p }: El<"td">) => <td className={tdClass(numeric(node))} {...p} />,
};

const noteComponents = { ...components, a: link(WEB_LINK) };

export interface MarkdownProps {
  text: string;
  streaming?: boolean;
  note?: boolean;
  /** `document`: a long reply set as a document, at line height 1.6, with heading ids. */
  variant?: "bubble" | "document";
  /**
   * Goes before every heading id, with a `-`. The chat passes the message's id, since one
   * page shows many replies and two of them can have the same heading. A page of its own
   * (T50) leaves it out and gets the ids `extractHeadings` gives.
   */
  idPrefix?: string;
  className?: string;
}

/**
 * Bot Markdown. Re-renders only when its props change. `note` is for a bot's words inside a
 * note: the same safe rendering, with links to http and https only. In `document` every
 * heading from h1 to h4 gets an id from `headingId`, the same ids `extractHeadings` gives.
 */
export const Markdown = memo(function Markdown(props: MarkdownProps) {
  const parts = props.note ? noteComponents : components;
  const document = props.variant === "document";
  const { idPrefix } = props;
  const rehype = useMemo(
    () =>
      !document
        ? REHYPE
        : idPrefix
          ? ([...SANITIZE, [replyBlocks, { ids: true, idPrefix }]] as RehypePlugins)
          : REHYPE_DOCUMENT,
    [document, idPrefix],
  );
  return (
    <Streaming.Provider value={props.streaming ?? false}>
      <Streamdown
        mode={props.streaming ? "streaming" : "static"}
        parseIncompleteMarkdown={props.streaming ?? false}
        controls={false}
        lineNumbers={false}
        linkSafety={{ enabled: false }}
        rehypePlugins={rehype}
        components={parts as ComponentProps<typeof Streamdown>["components"]}
        className={cn(
          "kv-markdown space-y-(--reply-gap) [overflow-wrap:anywhere]",
          document && "text-body leading-(--leading-reply)",
          props.className,
        )}
      >
        {props.text}
      </Streamdown>
    </Streaming.Provider>
  );
});
