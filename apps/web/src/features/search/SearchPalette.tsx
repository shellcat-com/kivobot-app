import { SEARCH_KINDS, type SearchHit, type SearchKind } from "@kivobot/contracts";
import { BotAvatar, Button, cn, IconButton, Select } from "@kivobot/ui";
import { Command } from "cmdk";
import {
  ArrowLeft,
  CircleHelp,
  FileText,
  MessageSquare,
  MessageSquareText,
  NotebookPen,
  ShieldCheck,
  User,
  Users,
  Wallet,
  Workflow,
  Wrench,
} from "lucide-react";
import { type ComponentType, type KeyboardEvent, useEffect, useMemo, useState } from "react";
import { t } from "../../copy/en";
import { useAppStore, useBots } from "../../hooks";
import {
  excerptParts,
  groupByBot,
  hasFilters,
  hitTime,
  NO_FILTERS,
  type SearchFilters,
  WHEN_FILTERS,
  type WhenFilter,
} from "./logic";
import { openChatAt } from "./open";
import { useSearch } from "./useSearch";

// The palette's search across every chat (T38). It replaces the commands while it is open:
// a box for the words, three filter chips (bot, kind, time), and the hits grouped by bot,
// newest first. Arrow keys move, Enter opens the chat at that item, Backspace in an empty
// box goes back to the commands, Esc closes the palette.

const KIND_ICON: Record<SearchHit["kind"], ComponentType<{ className?: string }>> = {
  user_message: User,
  bot_message: MessageSquareText,
  tool_call: Wrench,
  approval: ShieldCheck,
  question: CircleHelp,
  helper: Users,
  reasoning: MessageSquare,
  plan: NotebookPen,
  note: MessageSquare,
  limit_reached: Wallet,
  workflow_review: Workflow,
  page: FileText,
  progress: NotebookPen,
};

const ANY = "any";
const MORE = "search:more";

const groupHeadingClass =
  "[&_[cmdk-group-heading]]:px-2 [&_[cmdk-group-heading]]:pt-2 [&_[cmdk-group-heading]]:pb-1";

// The Select's own classes come first, so these override with `!`: a chip is a pill as
// wide as its words, at the control height (44 px on a touch screen).
const chipClass =
  "min-w-0! shrink-0 gap-1 rounded-full! pr-2! pl-3! text-small! shadow-none! whitespace-nowrap";

function Chip(props: {
  label: string;
  value: string;
  options: Array<{ value: string; label: string }>;
  active: boolean;
  onChange: (value: string) => void;
  testId: string;
}) {
  return (
    <div data-testid={props.testId} data-active={props.active ? "true" : undefined}>
      <Select
        aria-label={props.label}
        value={props.value}
        options={props.options}
        onValueChange={props.onChange}
        className={cn(
          chipClass,
          props.active
            ? "border-accent bg-surface-3 font-medium text-fg"
            : "border-border-control text-muted",
        )}
      />
    </div>
  );
}

function Excerpt(props: { hit: SearchHit }) {
  const parts = excerptParts(props.hit.excerpt, props.hit.marks);
  return (
    <span className="min-w-0 flex-1 truncate">
      {parts.map((part, i) =>
        part.mark ? (
          <mark
            // biome-ignore lint/suspicious/noArrayIndexKey: parts of one fixed string.
            key={i}
            className="bg-transparent font-semibold text-fg underline decoration-accent decoration-2 underline-offset-2"
          >
            {part.text}
          </mark>
        ) : (
          // biome-ignore lint/suspicious/noArrayIndexKey: parts of one fixed string.
          <span key={i}>{part.text}</span>
        ),
      )}
    </span>
  );
}

export function SearchPalette(props: {
  initialText: string;
  onBack: (text: string) => void;
  onClose: () => void;
}) {
  const [text, setText] = useState(props.initialText);
  const [filters, setFilters] = useState<SearchFilters>(NO_FILTERS);
  const { bots, byId } = useBots();
  // A hit in a group chat says which group (T41).
  const groupsById = useAppStore((s) => s.groups);
  const { result, retry, loadMore } = useSearch(text, filters);
  const now = new Date();
  const query = text.trim();

  const botOptions = useMemo(
    () => [
      { value: ANY, label: t("search.bot.all") },
      ...[...bots]
        .sort((a, b) => a.name.localeCompare(b.name))
        .map((b) => ({ value: b.id, label: b.name })),
    ],
    [bots],
  );
  const kindOptions = [
    { value: ANY, label: t("search.kind.any") },
    ...SEARCH_KINDS.map((k) => ({ value: k, label: t(`search.kind.${k}`) })),
  ];
  const whenOptions = WHEN_FILTERS.map((w) => ({ value: w, label: t(`search.when.${w}`) }));

  const open = (hit: SearchHit) => {
    props.onClose();
    void openChatAt(hit.botId, hit.itemId, hit.createdAt, hit.groupId);
  };

  const onKeyDown = (event: KeyboardEvent<HTMLInputElement>) => {
    if (event.key === "Backspace" && text === "") {
      event.preventDefault();
      props.onBack("");
    }
  };

  const hits = result.state === "ready" ? result.hits : [];
  // The highlighted row. New results keep it when it is still there, else the first hit.
  const [selected, setSelected] = useState("");
  const ids = hits.map((h) => h.itemId).join(" ");
  useEffect(() => {
    const list = ids === "" ? [] : ids.split(" ");
    setSelected((now) => (list.includes(now) || now === MORE ? now : (list[0] ?? "")));
  }, [ids]);
  const groups = groupByBot(hits);
  const filtered = hasFilters(filters);
  const announce =
    result.state === "ready"
      ? result.nextCursor
        ? t("search.countMore", { n: hits.length })
        : t("search.count", { n: hits.length })
      : result.state === "loading"
        ? t("search.searching")
        : "";

  return (
    <Command
      label={t("search.palette.title")}
      shouldFilter={false}
      value={selected}
      onValueChange={setSelected}
      loop
      className="flex min-h-0 flex-col gap-2"
      data-testid="search-palette"
    >
      <div className="flex items-center gap-1">
        <IconButton label={t("search.back")} onClick={() => props.onBack(text)}>
          <ArrowLeft className="size-4" strokeWidth={1.5} aria-hidden="true" />
        </IconButton>
        <Command.Input
          autoFocus
          value={text}
          onValueChange={setText}
          onKeyDown={onKeyDown}
          aria-label={t("search.inputLabel")}
          placeholder={t("search.placeholder")}
          data-testid="search-input"
          className="h-(--control-height-lg) min-w-0 flex-1 rounded-control border border-border-control bg-surface-3 px-3 font-ui text-body text-fg placeholder:text-faint"
        />
      </div>

      <fieldset className="-mx-1 m-0 flex min-w-0 gap-2 overflow-x-auto border-0 p-0 px-1 pb-1">
        <legend className="sr-only">{t("search.filters")}</legend>
        <Chip
          label={t("search.bot.label")}
          value={filters.botId ?? ANY}
          options={botOptions}
          active={filters.botId !== null}
          onChange={(v) => setFilters((f) => ({ ...f, botId: v === ANY ? null : v }))}
          testId="search-filter-bot"
        />
        <Chip
          label={t("search.kind.label")}
          value={filters.kind ?? ANY}
          options={kindOptions}
          active={filters.kind !== null}
          onChange={(v) =>
            setFilters((f) => ({ ...f, kind: v === ANY ? null : (v as SearchKind) }))
          }
          testId="search-filter-kind"
        />
        <Chip
          label={t("search.when.label")}
          value={filters.when}
          options={whenOptions}
          active={filters.when !== "any"}
          onChange={(v) => setFilters((f) => ({ ...f, when: v as WhenFilter }))}
          testId="search-filter-when"
        />
      </fieldset>

      {result.state === "ready" && result.indexing ? (
        <p className="px-2 text-caption text-muted" data-testid="search-indexing">
          {t("search.indexing", {
            percent:
              result.indexing.total === 0
                ? 0
                : Math.floor((result.indexing.done / result.indexing.total) * 100),
          })}
        </p>
      ) : null}

      {result.state === "ready" && result.ignoredTerms > 0 ? (
        <p className="px-2 text-caption text-muted" data-testid="search-ignored">
          {t("search.ignored", { n: result.ignoredTerms })}
        </p>
      ) : null}

      <p role="status" className="sr-only">
        {announce}
      </p>

      <Command.List
        className="max-h-[min(calc(var(--space-12)*8),55dvh)] overflow-y-auto"
        data-testid="search-results"
      >
        {result.state === "idle" ? (
          <p className="px-2 py-6 text-center text-small text-muted">{t("search.hint")}</p>
        ) : null}
        {result.state === "loading" ? (
          <p className="animate-[kv-fade_var(--duration-popover)_var(--ease)_200ms_backwards] px-2 py-6 text-center text-small text-muted">
            {t("search.searching")}
          </p>
        ) : null}
        {result.state === "error" ? (
          <div role="alert" className="flex flex-col items-center gap-2 px-2 py-6">
            <p className="text-center text-small text-danger">
              {t("search.failed", { reason: result.reason })}
            </p>
            <Button variant="secondary" onClick={retry}>
              {t("search.retry")}
            </Button>
          </div>
        ) : null}
        {result.state === "ready" && hits.length === 0 ? (
          <div className="flex flex-col items-center gap-2 px-2 py-6" data-testid="search-empty">
            <p className="text-center text-small text-muted">
              {filtered
                ? t("search.emptyFiltered", { text: query })
                : t("search.empty", { text: query })}
            </p>
            {filtered ? (
              <Button variant="secondary" onClick={() => setFilters(NO_FILTERS)}>
                {t("search.clearFilters")}
              </Button>
            ) : (
              <p className="text-center text-caption text-faint">{t("search.hint")}</p>
            )}
          </div>
        ) : null}

        {groups.map((group) => {
          const bot = byId[group.botId];
          const name = bot?.name ?? t("search.unknownBot");
          return (
            <Command.Group
              key={group.botId}
              className={groupHeadingClass}
              heading={
                <span className="flex items-center gap-2 text-caption font-medium text-muted">
                  {bot ? (
                    <BotAvatar
                      shape={bot.avatar.shape}
                      color={bot.avatar.color}
                      size={24}
                      animate={false}
                    />
                  ) : null}
                  <span className="truncate">{name}</span>
                </span>
              }
              data-testid="search-group"
            >
              {group.hits.map((hit) => {
                const Icon = KIND_ICON[hit.kind];
                const kind = t(`search.item.${hit.kind}`);
                const when = hitTime(hit.createdAt, now, { yesterday: t("search.yesterday") });
                return (
                  <Command.Item
                    key={hit.itemId}
                    value={hit.itemId}
                    onSelect={() => open(hit)}
                    data-testid="search-hit"
                    data-item-id={hit.itemId}
                    aria-label={t("search.resultLabel", {
                      kind,
                      bot: name,
                      when,
                      text: hit.excerpt,
                    })}
                    className="flex h-(--menu-row-height) cursor-default items-center gap-2 rounded-control px-2 text-body text-fg data-[selected=true]:bg-surface-3"
                  >
                    <Icon className="size-4 shrink-0 text-muted" aria-hidden="true" />
                    <Excerpt hit={hit} />
                    {hit.groupId && groupsById[hit.groupId] ? (
                      <span
                        className="max-w-32 shrink-0 truncate text-caption text-faint"
                        data-testid="search-hit-group"
                      >
                        {groupsById[hit.groupId]?.name}
                      </span>
                    ) : null}
                    <span className="shrink-0 text-caption text-muted tabular-nums">{when}</span>
                  </Command.Item>
                );
              })}
            </Command.Group>
          );
        })}

        {result.state === "ready" && result.nextCursor ? (
          <Command.Item
            value={MORE}
            onSelect={loadMore}
            disabled={result.loadingMore}
            data-testid="search-more"
            className="mt-1 flex h-(--menu-row-height) cursor-default items-center justify-center rounded-control px-2 text-small text-muted data-[disabled=true]:opacity-50 data-[selected=true]:bg-surface-3"
          >
            {result.loadingMore
              ? t("search.loadingMore")
              : result.moreError
                ? t("search.moreRetry")
                : t("search.more")}
          </Command.Item>
        ) : null}
        {result.state === "ready" && result.moreError ? (
          <p
            role="alert"
            className="px-2 py-1 text-center text-small text-danger"
            data-testid="search-more-error"
          >
            {t("search.moreFailed", { reason: result.moreError })}
          </p>
        ) : null}
      </Command.List>
    </Command>
  );
}
