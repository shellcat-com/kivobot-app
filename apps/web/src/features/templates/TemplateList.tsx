import type { BotTemplate } from "@kivobot/contracts";
import { Button, cn, Input, ScrollArea, Skeleton } from "@kivobot/ui";
import { Search } from "lucide-react";
import { useId } from "react";
import { t } from "../../copy/en";
import { useWidthClass } from "../shell/layout";
import { CATEGORY_CHIPS, type CategoryChip, filterTemplates } from "./filter";
import { TemplateRow } from "./TemplateRow";
import type { TemplatesState } from "./useTemplates";

/**
 * The list half of the gallery: a search box, category chips, and two columns of rows.
 * It draws every state of the Template gallery row in master plan 5.2: loading, empty
 * search, error with Retry, and the list.
 */
export function TemplateList(props: {
  state: TemplatesState & { retry: () => void };
  /** False while the daemon is unreachable and nothing was loaded yet. */
  online: boolean;
  query: string;
  onQuery: (query: string) => void;
  category: CategoryChip;
  onCategory: (category: CategoryChip) => void;
  onPick: (template: BotTemplate) => void;
  animate?: boolean;
}) {
  const searchId = useId();
  const { state } = props;
  const shown =
    state.status === "ready" ? filterTemplates(state.templates, props.category, props.query) : [];

  return (
    <div className="flex min-h-0 flex-1 flex-col gap-3">
      <div className="flex flex-col gap-3">
        <div className="relative">
          <label htmlFor={searchId} className="sr-only">
            {t("templates.search.label")}
          </label>
          <Search
            className="pointer-events-none absolute top-1/2 left-3 size-4 -translate-y-1/2 text-muted"
            strokeWidth={1.5}
            aria-hidden="true"
          />
          <Input
            id={searchId}
            type="search"
            value={props.query}
            autoFocus
            placeholder={t("templates.search.placeholder")}
            className="w-full pl-9"
            onChange={(e) => props.onQuery(e.target.value)}
            onKeyDown={(e) => {
              // Enter opens the first match, so a keyboard user does not have to Tab there.
              const first = shown[0];
              if (e.key === "Enter" && first) {
                e.preventDefault();
                props.onPick(first);
              }
            }}
            data-testid="template-search"
          />
        </div>
        <fieldset className="m-0 flex min-w-0 flex-wrap gap-2 border-0 p-0">
          <legend className="sr-only">{t("templates.categories.label")}</legend>
          {CATEGORY_CHIPS.map((chip) => {
            const on = chip === props.category;
            return (
              <button
                key={chip}
                type="button"
                aria-pressed={on}
                onClick={() => props.onCategory(chip)}
                data-testid={`template-chip-${chip}`}
                className={cn(
                  "h-7 whitespace-nowrap rounded-full px-3 text-small",
                  on ? "bg-fg font-medium text-bg" : "bg-surface-2 text-fg hover:bg-surface-3",
                )}
              >
                {t(`templates.categories.${chip}`)}
              </button>
            );
          })}
        </fieldset>
      </div>
      <ScrollArea className="min-h-0 flex-1" label={t("templates.title")}>
        <Body {...props} shown={shown} />
      </ScrollArea>
    </div>
  );
}

function Body(props: Parameters<typeof TemplateList>[0] & { shown: BotTemplate[] }) {
  const { state } = props;
  // Two columns from the medium width class (840 px), one below, as the shell does.
  const columns = useWidthClass() === "narrow" ? "grid-cols-1" : "grid-cols-2";
  if (state.status === "loading") {
    return (
      <div role="status" className="flex flex-col gap-3 pt-1" data-testid="template-loading">
        <p className="text-small text-muted">
          {props.online ? t("templates.loading") : t("templates.waiting")}
        </p>
        <div className={cn("grid gap-x-3 gap-y-1", columns)}>
          {[0, 1, 2, 3, 4, 5].map((i) => (
            <div key={i} className="flex items-center gap-3 p-3">
              <Skeleton className="size-(--avatar-md) shrink-0 rounded-full" />
              <div className="flex flex-1 flex-col gap-2">
                <Skeleton className="h-4 w-24" />
                <Skeleton className="h-3 w-full" />
              </div>
              <Skeleton className="h-(--control-height) w-14" />
            </div>
          ))}
        </div>
      </div>
    );
  }
  if (state.status === "error") {
    return (
      <div
        role="alert"
        className="flex flex-col items-start gap-3 pt-1"
        data-testid="template-error"
      >
        <p className="text-body text-danger">
          {t("templates.loadFailed", { reason: state.error })}
        </p>
        <Button variant="secondary" onClick={state.retry}>
          {t("templates.retry")}
        </Button>
      </div>
    );
  }
  if (props.shown.length === 0) {
    return (
      <div
        role="status"
        className="flex flex-col items-start gap-1 pt-1"
        data-testid="template-empty"
      >
        <p className="font-medium">{t("templates.empty.title")}</p>
        <p className="text-small text-muted">{t("templates.empty.hint")}</p>
        {props.query ? (
          <Button variant="text" className="-ml-3" onClick={() => props.onQuery("")}>
            {t("templates.empty.clear")}
          </Button>
        ) : null}
      </div>
    );
  }
  return (
    <ul className={cn("grid gap-x-3 gap-y-1", columns)} data-testid="template-list">
      {props.shown.map((template) => (
        <TemplateRow
          key={template.id}
          template={template}
          onPick={props.onPick}
          {...(props.animate === undefined ? {} : { animate: props.animate })}
        />
      ))}
    </ul>
  );
}
