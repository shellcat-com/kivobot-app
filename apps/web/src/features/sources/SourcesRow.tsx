import { Popover } from "@kivobot/ui";
import { useId } from "react";
import { t } from "../../copy/en";
import { useAppStore } from "../../hooks";
import type { MessageAddOnProps } from "../chat/registry";
import type { Source } from "./extract";
import { SiteIcon } from "./SiteIcon";
import { selectSources } from "./select";

// The "Sources" row under the last reply of a run (M2, T52): up to CHIPS chips, each the site's
// icon and host, opening the page in a new tab. More than that adds "+N more", which opens the
// whole list with titles and addresses. A run with no sources has no row at all.

export const CHIPS = 6;

const letterOf = (host: string) => (host.match(/[a-z0-9]/i)?.[0] ?? "?").toUpperCase();

function Chip(props: { source: Source }) {
  const { source } = props;
  return (
    <li className="min-w-0">
      <a
        href={source.url}
        target="_blank"
        rel="noopener noreferrer"
        title={source.title ? `${source.title}\n${source.url}` : source.url}
        aria-label={t("botTools.sources.opens", { host: source.title ?? source.host })}
        data-testid="source-chip"
        className="inline-flex h-(--control-height) max-w-full min-w-0 items-center gap-1.5 rounded-full border border-border px-2 text-caption text-fg whitespace-nowrap hover:bg-(--hover-wash)"
      >
        <SiteIcon host={source.iconHost} letter={letterOf(source.host)} />
        <span className="min-w-0 truncate">{source.host}</span>
      </a>
    </li>
  );
}

function MoreList(props: { sources: Source[]; hidden: number }) {
  const { sources } = props;
  const label = t("botTools.sources.moreLabel", { n: sources.length });
  return (
    <li>
      <Popover
        label={label}
        align="start"
        side="bottom"
        className="w-80 max-w-[calc(100vw-var(--space-8))]"
        trigger={
          <button
            type="button"
            data-testid="sources-more"
            className="inline-flex h-(--control-height) items-center rounded-full border border-border px-2 text-caption text-muted whitespace-nowrap tabular-nums hover:bg-(--hover-wash) hover:text-fg"
          >
            {t("botTools.sources.more", { n: props.hidden })}
          </button>
        }
      >
        <p className="pb-2 text-caption font-medium text-muted">{label}</p>
        <ul
          className="-mx-1 flex max-h-(--list-max-height) flex-col overflow-y-auto"
          data-testid="sources-list"
        >
          {sources.map((s) => (
            <li key={s.url}>
              <a
                href={s.url}
                target="_blank"
                rel="noopener noreferrer"
                className="flex min-w-0 items-start gap-2 rounded-control px-1 py-1.5 hover:bg-(--hover-wash)"
              >
                <span className="pt-0.5">
                  <SiteIcon host={s.iconHost} letter={letterOf(s.host)} />
                </span>
                <span className="flex min-w-0 flex-col">
                  <span className="text-small text-fg [overflow-wrap:anywhere]">
                    {s.title ?? s.host}
                  </span>
                  <span className="text-caption text-muted [overflow-wrap:anywhere]">{s.url}</span>
                </span>
              </a>
            </li>
          ))}
        </ul>
      </Popover>
    </li>
  );
}

/** Draws the row for a list of sources. Nothing when the list is empty. */
export function SourcesList(props: { sources: Source[] }) {
  const { sources } = props;
  const labelId = useId();
  if (sources.length === 0) return null;
  const shown = sources.slice(0, CHIPS);
  return (
    <div
      data-testid="sources-row"
      className="flex max-w-(--reading-width) min-w-0 flex-wrap items-center gap-x-2 gap-y-1.5"
    >
      <span id={labelId} className="text-caption font-medium text-muted">
        {t("botTools.sources.label")}
      </span>
      <ul aria-labelledby={labelId} className="flex min-w-0 flex-wrap items-center gap-1.5">
        {shown.map((s) => (
          <Chip key={s.url} source={s} />
        ))}
        {sources.length > CHIPS ? (
          <MoreList sources={sources} hidden={sources.length - CHIPS} />
        ) : null}
      </ul>
    </div>
  );
}

/** The message add-on: the sources of the reply's run. */
export function SourcesRow({ item }: MessageAddOnProps) {
  const sources = useAppStore((s) => selectSources(s.items, item.runId));
  return <SourcesList sources={sources} />;
}
