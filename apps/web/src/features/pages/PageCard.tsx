import type { PageItem } from "@kivobot/contracts";
import { Button, Skeleton } from "@kivobot/ui";
import { Copy, ExternalLink, FolderOpen } from "lucide-react";
import { useId, useState } from "react";
import { t } from "../../copy/en";
import type { ItemRendererProps } from "../chat/registry";
import { fetchPageText, pageFileUrl } from "./api";
import { parseCsv } from "./csv";
import { KIND_ICON, previewLines } from "./logic";
import { PageReader } from "./PageReader";
import { useLoad } from "./useLoad";
import { usePageActions } from "./usePageActions";

// The page card in the chat (M2, T50): a kind icon, the title, a line for an updated or
// missing file, the summary, a small preview, and Open, Open in browser, Show in Finder, and
// Copy. The title and summary are text, never HTML.

function MarkdownPreview({ page }: { page: PageItem }) {
  const { result } = useLoad(
    (signal) => fetchPageText(page, page.version, { head: true, signal }),
    [page.pageId, page.version],
  );
  if (result.state === "loading") return <PreviewSkeleton lines={4} />;
  if (result.state === "failed") return <PreviewNote text={t("pages.card.previewFailed")} />;
  const lines = previewLines(result.value, 4);
  return (
    <div className="flex flex-col gap-0.5 text-small text-muted" data-testid="page-preview">
      {lines.map((line, i) => (
        // biome-ignore lint/suspicious/noArrayIndexKey: the lines never move.
        <p key={i} className="truncate">
          {line}
        </p>
      ))}
    </div>
  );
}

function CsvPreview({ page }: { page: PageItem }) {
  const { result } = useLoad(
    (signal) => fetchPageText(page, page.version, { head: true, signal }),
    [page.pageId, page.version],
  );
  if (result.state === "loading") return <PreviewSkeleton lines={4} />;
  if (result.state === "failed") return <PreviewNote text={t("pages.card.previewFailed")} />;
  const table = parseCsv(result.value, 3, 6);
  return (
    <div className="overflow-x-auto rounded-control" data-testid="page-preview">
      <table className="w-full border-collapse text-small tabular-nums">
        <thead>
          <tr className="border-border border-b bg-surface-3">
            {table.header.map((cell, i) => (
              // biome-ignore lint/suspicious/noArrayIndexKey: columns never move.
              <th key={i} className="max-w-40 truncate px-2 py-1 text-left font-semibold">
                {cell}
              </th>
            ))}
          </tr>
        </thead>
        <tbody>
          {table.rows.map((row, r) => (
            // biome-ignore lint/suspicious/noArrayIndexKey: rows never move.
            <tr key={r} className="border-border border-b last:border-b-0">
              {table.header.map((_, c) => (
                // biome-ignore lint/suspicious/noArrayIndexKey: columns never move.
                <td key={c} className="max-w-40 truncate px-2 py-1 text-muted">
                  {row[c] ?? ""}
                </td>
              ))}
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

function PreviewSkeleton({ lines }: { lines: number }) {
  return (
    <div className="flex flex-col gap-1.5" data-testid="page-preview-loading">
      {Array.from({ length: lines }, (_, i) => (
        // biome-ignore lint/suspicious/noArrayIndexKey: placeholders.
        <Skeleton key={i} className="h-3.5" style={{ width: `${90 - i * 12}%` }} />
      ))}
    </div>
  );
}

function PreviewNote({ text }: { text: string }) {
  return <p className="text-small text-muted">{text}</p>;
}

function Preview({ page }: { page: PageItem }) {
  switch (page.pageKind) {
    case "markdown":
      return <MarkdownPreview page={page} />;
    case "csv":
      return <CsvPreview page={page} />;
    case "image":
      return (
        <img
          src={pageFileUrl(page, page.version)}
          alt=""
          loading="lazy"
          className="max-h-40 w-auto max-w-full self-start rounded-control object-contain"
          data-testid="page-preview"
        />
      );
    default:
      return (
        <p className="text-small text-muted" data-testid="page-preview">
          {t("pages.card.noPreview", { kind: t(`pages.kind.${page.pageKind}`) })}
        </p>
      );
  }
}

export function PageCard({ item, context }: ItemRendererProps<"page">) {
  const [open, setOpen] = useState(false);
  const titleId = useId();
  const Icon = KIND_ICON[item.pageKind];
  const actions = usePageActions(item, context.bot, item.version);
  if (context.nested) {
    return (
      <p className="flex items-center gap-2 text-small text-muted" data-testid="page-card-line">
        <Icon className="size-4 shrink-0" strokeWidth={1.5} aria-hidden="true" />
        {t("pages.card.nested", { title: item.title })}
      </p>
    );
  }
  const offline = t("pages.offline");
  return (
    <article
      aria-labelledby={titleId}
      className="flex w-full max-w-(--reading-width) flex-col gap-3 rounded-card bg-surface-2 p-3 text-body text-fg"
      data-testid="page-card"
      data-kind={item.pageKind}
      data-status={item.status}
    >
      <div className="flex items-start gap-3">
        <Icon className="mt-0.5 size-5 shrink-0 text-muted" strokeWidth={1.5} aria-hidden="true" />
        <div className="flex min-w-0 flex-1 flex-col gap-1">
          <h3 id={titleId} className="text-section font-semibold [overflow-wrap:anywhere]">
            <span className="sr-only">{t("pages.card.label")}: </span>
            {item.title}
          </h3>
          {item.status === "missing" ? (
            <p className="text-caption text-warning" data-testid="page-card-status">
              {t("pages.card.missing")}
            </p>
          ) : item.status === "updated" ? (
            <p className="text-caption text-muted tabular-nums" data-testid="page-card-status">
              {t("pages.card.updated", {
                version: item.version,
                time: new Date(item.updatedAt).toLocaleTimeString(undefined, {
                  hour: "numeric",
                  minute: "2-digit",
                }),
              })}
            </p>
          ) : null}
          <p className="text-small text-muted [overflow-wrap:anywhere]">{item.summary}</p>
        </div>
      </div>
      <Preview page={item} />
      <div className="flex flex-wrap items-center gap-2">
        <Button
          variant="primary"
          aria-haspopup="dialog"
          onClick={() => setOpen(true)}
          data-testid="page-open"
        >
          {t("pages.card.open")}
        </Button>
        {actions.opensHere ? (
          <>
            <Button
              variant="text"
              icon={<ExternalLink className="size-4" strokeWidth={1.5} aria-hidden="true" />}
              busy={actions.busy === "browser"}
              disabled={!actions.online}
              disabledReason={offline}
              onClick={actions.browser}
              data-testid="page-browser"
            >
              {t("pages.card.browser")}
            </Button>
            <Button
              variant="text"
              icon={<FolderOpen className="size-4" strokeWidth={1.5} aria-hidden="true" />}
              busy={actions.busy === "finder"}
              disabled={!actions.online}
              disabledReason={offline}
              onClick={actions.finder}
              data-testid="page-finder"
            >
              {t("pages.card.finder")}
            </Button>
          </>
        ) : null}
        <Button
          variant="text"
          icon={<Copy className="size-4" strokeWidth={1.5} aria-hidden="true" />}
          busy={actions.busy === "copy"}
          onClick={() => actions.copy()}
          data-testid="page-copy"
        >
          {actions.flash ?? t("pages.card.copy")}
        </Button>
        <span role="status" className="sr-only">
          {actions.flash ?? ""}
        </span>
      </div>
      {actions.error ? (
        <p role="alert" className="text-small text-danger">
          {actions.error}
        </p>
      ) : null}
      {open ? (
        <PageReader page={item} bot={context.bot} open={open} onOpenChange={setOpen} />
      ) : null}
    </article>
  );
}
