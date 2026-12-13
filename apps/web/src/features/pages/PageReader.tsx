import { type Bot, PAGE_LIMITS, type PageItem, type PageVersion } from "@kivobot/contracts";
import { Button, cn, Dialog, DialogClose, IconButton, Menu, Skeleton } from "@kivobot/ui";
import {
  ChevronDown,
  Copy,
  ExternalLink,
  FolderOpen,
  ListTree,
  MoreHorizontal,
  Printer,
  X,
} from "lucide-react";
import { type RefObject, useMemo, useRef, useState } from "react";
import { t } from "../../copy/en";
import { extractHeadings, type Heading, Markdown } from "../chat/markdown";
import { useWidthClass } from "../shell/layout";
import { fetchPageText, getPage, pageFileUrl } from "./api";
import { numericColumns, parseCsv } from "./csv";
import { columnsLine, KIND_ICON, rowsLine, whenText } from "./logic";
import { PageFrame } from "./PageFrame";
import { reducedMotion, useLoad, useMinWidth } from "./useLoad";
import { usePageActions } from "./usePageActions";

// The page reader (M2, T50): a large dialog, up to 1,080 px wide and 90 % of the window high,
// a full-screen sheet below 840 px. The header holds the kind icon, the title, a version menu,
// and the actions; the body draws the page by its kind. Markdown has an "On this page" list:
// a column at the left from 1,000 px, a Contents menu below that.

/** Markdown and CSV print the reader body alone. */
const PRINT_CSS = `@media print {
  body * { visibility: hidden !important; }
  [data-page-print], [data-page-print] * { visibility: visible !important; }
  [role="dialog"]:has([data-page-dialog]), [data-page-dialog] { position: static !important; transform: none !important; width: auto !important;
    height: auto !important; max-height: none !important; overflow: visible !important; box-shadow: none !important; }
  [data-page-print] { position: absolute !important; left: 0 !important; top: 0 !important; width: 100% !important;
    height: auto !important; overflow: visible !important; }
  [data-page-print] thead { position: static !important; }
}`;

function ReaderError(props: { reason: string; retry(): void; online: boolean }) {
  return (
    <div
      role="alert"
      className="flex flex-col items-start gap-3 p-6"
      data-testid="page-reader-error"
    >
      <p className="text-body">{t("pages.reader.failed", { reason: props.reason })}</p>
      <Button onClick={props.retry} disabled={!props.online} disabledReason={t("pages.offline")}>
        {t("pages.reader.retry")}
      </Button>
    </div>
  );
}

function BodySkeleton() {
  return (
    <div className="flex flex-col gap-3 p-6" data-testid="page-reader-loading">
      <span className="sr-only" role="status">
        {t("pages.reader.loading")}
      </span>
      <Skeleton className="h-6 w-1/2" />
      {[92, 86, 95, 70, 88, 60].map((w) => (
        <Skeleton key={w} className="h-4" style={{ width: `${w}%` }} />
      ))}
    </div>
  );
}

/** Scrolls to a heading and puts focus on it. Smooth only without reduced motion. */
function goTo(body: HTMLElement | null, id: string): void {
  const el = body?.querySelector<HTMLElement>(`#${CSS.escape(id)}`);
  if (!el) return;
  el.scrollIntoView({ behavior: reducedMotion() ? "auto" : "smooth", block: "start" });
  el.tabIndex = -1;
  el.focus({ preventScroll: true });
}

function ContentsList(props: { headings: Heading[]; body: RefObject<HTMLDivElement | null> }) {
  return (
    <nav
      aria-label={t("pages.reader.onThisPage")}
      className="hidden w-[200px] shrink-0 flex-col gap-1 overflow-y-auto py-6 pr-2 pl-4 min-[1000px]:flex"
      data-testid="page-contents"
    >
      <h3 className="px-2 pb-1 text-caption font-medium text-faint">
        {t("pages.reader.onThisPage")}
      </h3>
      {props.headings.map((h) => (
        <button
          key={h.id}
          type="button"
          onClick={() => goTo(props.body.current, h.id)}
          className={cn(
            "rounded-control px-2 py-1 text-left text-small text-muted hover:bg-(--hover-wash) hover:text-fg",
            h.level === 3 && "pl-5",
          )}
        >
          {h.text}
        </button>
      ))}
    </nav>
  );
}

function ContentsMenu(props: { headings: Heading[]; body: RefObject<HTMLDivElement | null> }) {
  // The heading takes focus once the menu has closed, in place of the menu's button.
  const chosen = useRef<string | null>(null);
  return (
    <Menu.Root>
      <Menu.Trigger asChild>
        <Button
          variant="text"
          icon={<ListTree className="size-4" strokeWidth={1.5} aria-hidden="true" />}
          data-testid="page-contents-menu"
        >
          {t("pages.reader.contents")}
        </Button>
      </Menu.Trigger>
      <Menu.Content
        align="start"
        className="max-h-80 overflow-y-auto"
        onCloseAutoFocus={(event) => {
          const id = chosen.current;
          if (id === null) return;
          chosen.current = null;
          event.preventDefault();
          goTo(props.body.current, id);
        }}
      >
        {props.headings.map((h) => (
          <Menu.Item
            key={h.id}
            className={cn(h.level === 3 && "pl-6")}
            onSelect={() => {
              chosen.current = h.id;
            }}
          >
            {h.text}
          </Menu.Item>
        ))}
      </Menu.Content>
    </Menu.Root>
  );
}

function MarkdownBody(props: {
  text: string;
  headings: Heading[];
  body: RefObject<HTMLDivElement | null>;
}) {
  return (
    <div className="flex min-h-0 flex-1">
      {props.headings.length > 0 ? (
        <ContentsList headings={props.headings} body={props.body} />
      ) : null}
      <div
        ref={props.body}
        className="min-h-0 flex-1 overflow-y-auto px-4 py-6 min-[840px]:px-8"
        data-page-print=""
        data-testid="page-reader-body"
      >
        <Markdown
          text={props.text}
          variant="document"
          className="mx-auto max-w-(--reading-width)"
        />
      </div>
    </div>
  );
}

function CsvBody(props: { text: string }) {
  const table = useMemo(
    () => parseCsv(props.text, PAGE_LIMITS.csvRows, PAGE_LIMITS.csvColumns),
    [props.text],
  );
  const numeric = useMemo(() => numericColumns(table), [table]);
  const rows = rowsLine(table.rows.length, table.totalRows);
  const columns = columnsLine(table.header.length, table.totalColumns);
  return (
    <div className="flex min-h-0 flex-1 flex-col" data-page-print="" data-testid="page-reader-body">
      <section
        className="min-h-0 flex-1 overflow-auto"
        // biome-ignore lint/a11y/noNoninteractiveTabindex: a keyboard user scrolls the table from here.
        tabIndex={0}
        aria-label={t("pages.kind.csv")}
      >
        <table className="w-max border-collapse text-small" data-testid="page-csv">
          <thead className="sticky top-0 z-10 bg-surface-3">
            <tr>
              {table.header.map((cell, i) => (
                <th
                  // biome-ignore lint/suspicious/noArrayIndexKey: columns never move.
                  key={i}
                  scope="col"
                  className={cn(
                    "border-border border-b px-3 py-2 text-left font-semibold whitespace-nowrap",
                    numeric[i] && "text-right",
                  )}
                >
                  {cell}
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            {table.rows.map((row, r) => (
              // biome-ignore lint/suspicious/noArrayIndexKey: rows never move.
              <tr key={r} className="border-border border-b">
                {table.header.map((_, c) => (
                  <td
                    // biome-ignore lint/suspicious/noArrayIndexKey: columns never move.
                    key={c}
                    className={cn(
                      "max-w-96 px-3 py-2 align-top whitespace-pre-wrap",
                      numeric[c] && "text-right tabular-nums",
                    )}
                  >
                    {row[c] ?? ""}
                  </td>
                ))}
              </tr>
            ))}
          </tbody>
        </table>
        {table.rows.length === 0 ? (
          <p className="p-6 text-body text-muted">{t("pages.reader.emptyTable")}</p>
        ) : null}
      </section>
      {rows || columns ? (
        <p
          className="shrink-0 px-4 py-2 text-caption text-muted tabular-nums"
          data-testid="page-csv-count"
        >
          {[rows, columns].filter(Boolean).join(". ")}
        </p>
      ) : null}
    </div>
  );
}

function ImageBody(props: { page: PageItem; version: number }) {
  const [actual, setActual] = useState(false);
  return (
    <div className="flex min-h-0 flex-1 overflow-auto p-4" data-testid="page-reader-body">
      <button
        type="button"
        aria-pressed={actual}
        aria-label={actual ? t("pages.reader.imageActual") : t("pages.reader.imageFit")}
        onClick={() => setActual((a) => !a)}
        className={cn(
          "m-auto rounded-control",
          actual
            ? "cursor-zoom-out"
            : "flex h-full w-full cursor-zoom-in items-center justify-center",
        )}
        data-testid="page-image-toggle"
      >
        <img
          src={pageFileUrl(props.page, props.version)}
          alt={t("pages.reader.imageAlt", { title: props.page.title })}
          className={cn(actual ? "max-w-none" : "max-h-full max-w-full object-contain")}
        />
      </button>
    </div>
  );
}

function TextBody(props: {
  page: PageItem;
  version: number;
  bytes: number;
  online: boolean;
  body: RefObject<HTMLDivElement | null>;
  onText(text: string): void;
}) {
  const tooLarge =
    props.page.pageKind === "markdown" && props.bytes > PAGE_LIMITS.readerMarkdownBytes;
  const { result, retry } = useLoad(
    tooLarge
      ? null
      : (signal) =>
          fetchPageText(props.page, props.version, { signal }).then((text) => {
            props.onText(text);
            return text;
          }),
    [props.page.pageId, props.version],
  );
  const headings = useMemo(
    () =>
      result.state === "ready" && props.page.pageKind === "markdown"
        ? extractHeadings(result.value).filter((h) => h.level === 2 || h.level === 3)
        : [],
    [result, props.page.pageKind],
  );
  if (tooLarge) {
    return (
      <p className="p-6 text-body" role="status" data-testid="page-too-large">
        {t("pages.reader.tooLarge")}
      </p>
    );
  }
  if (result.state === "loading") return <BodySkeleton />;
  if (result.state === "failed") {
    return <ReaderError reason={result.reason} retry={retry} online={props.online} />;
  }
  return props.page.pageKind === "csv" ? (
    <CsvBody text={result.value} />
  ) : (
    <MarkdownBody text={result.value} headings={headings} body={props.body} />
  );
}

function VersionMenu(props: {
  versions: PageVersion[];
  current: number;
  latest: number;
  online: boolean;
  pick(version: number): void;
}) {
  const shown = props.versions.find((v) => v.version === props.current);
  const label = t("pages.reader.version", {
    version: props.current,
    latest: props.latest,
    when: shown ? whenText(shown.createdAt) : "",
  });
  if (props.versions.length <= 1) {
    return (
      <p className="text-caption text-muted tabular-nums" data-testid="page-version">
        {label}
      </p>
    );
  }
  return (
    <Menu.Root>
      <Menu.Trigger asChild disabled={!props.online}>
        <button
          type="button"
          aria-label={`${label}. ${t("pages.reader.versionsLabel")}`}
          className="inline-flex w-fit items-center gap-1 rounded-control px-1 text-caption text-muted tabular-nums hover:bg-(--hover-wash) hover:text-fg aria-disabled:opacity-50"
          aria-disabled={!props.online || undefined}
          data-testid="page-version"
        >
          {label}
          <ChevronDown className="size-3.5" strokeWidth={1.5} aria-hidden="true" />
        </button>
      </Menu.Trigger>
      <Menu.Content align="start">
        {[...props.versions].reverse().map((v) => (
          <Menu.Item
            key={v.version}
            onSelect={() => props.pick(v.version)}
            data-testid={`page-version-${v.version}`}
            aria-current={v.version === props.current || undefined}
          >
            {t("pages.reader.versionItem", { version: v.version, when: whenText(v.createdAt) })}
          </Menu.Item>
        ))}
      </Menu.Content>
    </Menu.Root>
  );
}

export function PageReader(props: {
  page: PageItem;
  bot: Bot | null;
  open: boolean;
  onOpenChange(open: boolean): void;
}) {
  const { page } = props;
  const narrow = useWidthClass() === "narrow";
  const wide = useMinWidth(1000);
  const [chosen, setChosen] = useState<number | null>(null);
  const version = chosen ?? page.version;
  const body = useRef<HTMLDivElement>(null);
  const text = useRef<string | null>(null);
  const actions = usePageActions(page, props.bot, version);
  const { online } = actions;
  const { result: info } = useLoad(() => getPage(page.pageId), [page.pageId, page.version]);
  const versions = info.state === "ready" ? info.value.versions : [];
  const bytes = versions.find((v) => v.version === version)?.bytes ?? page.bytes;
  const Icon = KIND_ICON[page.pageKind];
  const offline = t("pages.offline");

  const [headings, setHeadings] = useState<Heading[]>([]);
  const onText = (value: string) => {
    text.current = value;
    setHeadings(
      page.pageKind === "markdown"
        ? extractHeadings(value).filter((h) => h.level === 2 || h.level === 3)
        : [],
    );
  };
  const showContentsMenu = page.pageKind === "markdown" && headings.length > 0 && !wide;
  const print = page.pageKind === "markdown" || page.pageKind === "csv";
  // The other kinds print from the Mac's browser, which a phone cannot open.
  const canPrint = print || actions.opensHere;

  const actionButtons = narrow ? (
    <Menu.Root>
      <Menu.Trigger asChild>
        <IconButton label={t("pages.card.more")} noTooltip data-testid="page-reader-more">
          <MoreHorizontal className="size-4" strokeWidth={1.5} aria-hidden="true" />
        </IconButton>
      </Menu.Trigger>
      <Menu.Content align="end">
        {actions.opensHere ? (
          <>
            <Menu.Item
              icon={<ExternalLink strokeWidth={1.5} />}
              disabled={!online}
              onSelect={actions.browser}
            >
              {t("pages.card.browser")}
            </Menu.Item>
            <Menu.Item
              icon={<FolderOpen strokeWidth={1.5} />}
              disabled={!online}
              onSelect={actions.finder}
            >
              {t("pages.card.finder")}
            </Menu.Item>
          </>
        ) : null}
        <Menu.Item
          icon={<Copy strokeWidth={1.5} />}
          onSelect={() => actions.copy(text.current ?? undefined)}
        >
          {t("pages.card.copy")}
        </Menu.Item>
        {canPrint ? (
          <Menu.Item icon={<Printer strokeWidth={1.5} />} onSelect={actions.print}>
            {t("pages.reader.print")}
          </Menu.Item>
        ) : null}
      </Menu.Content>
    </Menu.Root>
  ) : (
    <>
      {actions.opensHere ? (
        <>
          <Button
            variant="text"
            icon={<ExternalLink className="size-4" strokeWidth={1.5} aria-hidden="true" />}
            onClick={actions.browser}
            busy={actions.busy === "browser"}
            disabled={!online}
            disabledReason={offline}
            data-testid="page-reader-browser"
          >
            {t("pages.card.browser")}
          </Button>
          <Button
            variant="text"
            icon={<FolderOpen className="size-4" strokeWidth={1.5} aria-hidden="true" />}
            onClick={actions.finder}
            busy={actions.busy === "finder"}
            disabled={!online}
            disabledReason={offline}
            data-testid="page-reader-finder"
          >
            {t("pages.card.finder")}
          </Button>
        </>
      ) : null}
      <Button
        variant="text"
        icon={<Copy className="size-4" strokeWidth={1.5} aria-hidden="true" />}
        onClick={() => actions.copy(text.current ?? undefined)}
        busy={actions.busy === "copy"}
        data-testid="page-reader-copy"
      >
        {actions.flash ?? t("pages.card.copy")}
      </Button>
      {canPrint ? (
        <Button
          variant="text"
          icon={<Printer className="size-4" strokeWidth={1.5} aria-hidden="true" />}
          onClick={actions.print}
          busy={actions.busy === "print"}
          disabled={!print && !online}
          disabledReason={offline}
          data-testid="page-reader-print"
        >
          {t("pages.reader.print")}
        </Button>
      ) : null}
    </>
  );

  return (
    <Dialog
      bare
      open={props.open}
      onOpenChange={props.onOpenChange}
      title={page.title}
      closeLabel={t("pages.reader.close")}
      className={cn(
        "gap-0! overflow-hidden! p-0!",
        narrow
          ? "h-dvh! max-h-none! w-screen! rounded-none!"
          : "h-[90dvh]! max-h-none! w-[min(1080px,calc(100vw-var(--space-12)))]!",
      )}
    >
      {print ? <style>{PRINT_CSS}</style> : null}
      <div className="flex min-h-0 flex-1 flex-col" data-page-dialog="" data-testid="page-reader">
        <header className="flex shrink-0 items-start gap-3 bg-(--sheet-rail) px-4 py-3 shadow-[0_1px_0_0_var(--border)]">
          <Icon
            className="mt-0.5 size-5 shrink-0 text-muted"
            strokeWidth={1.5}
            aria-hidden="true"
          />
          <div className="flex min-w-0 flex-1 flex-col gap-0.5">
            <p className="truncate text-section font-semibold" aria-hidden="true">
              {page.title}
            </p>
            {info.state === "ready" ? (
              <VersionMenu
                versions={versions}
                current={version}
                latest={page.version}
                online={online}
                pick={(v) => setChosen(v === page.version ? null : v)}
              />
            ) : info.state === "loading" ? (
              <Skeleton className="h-4 w-40" />
            ) : null}
          </div>
          <div className="flex shrink-0 items-center gap-1">
            {showContentsMenu ? <ContentsMenu headings={headings} body={body} /> : null}
            {actionButtons}
            <DialogClose asChild>
              <IconButton label={t("pages.reader.close")} noTooltip data-testid="page-reader-close">
                <X className="size-4" strokeWidth={1.5} aria-hidden="true" />
              </IconButton>
            </DialogClose>
          </div>
        </header>
        <span role="status" className="sr-only">
          {actions.flash ?? ""}
        </span>
        {actions.error ? (
          <p role="alert" className="shrink-0 px-4 pt-2 text-small text-danger">
            {actions.error}
          </p>
        ) : null}
        <div className="flex min-h-0 flex-1 flex-col bg-surface-1">
          {page.pageKind === "markdown" || page.pageKind === "csv" ? (
            <TextBody
              key={version}
              page={page}
              version={version}
              bytes={bytes}
              online={online}
              body={body}
              onText={onText}
            />
          ) : page.pageKind === "image" ? (
            <ImageBody page={page} version={version} />
          ) : (
            <div className="flex min-h-0 flex-1 flex-col p-3" data-testid="page-reader-body">
              <PageFrame
                pageId={page.pageId}
                version={version}
                pageKind={page.pageKind}
                title={page.title}
              />
            </div>
          )}
        </div>
      </div>
    </Dialog>
  );
}
