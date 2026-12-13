import {
  APP_TOOL_LEVELS,
  type AppInfo,
  type AppToolInfo,
  type AppToolLevel,
} from "@kivobot/contracts";
import { Button, cn, Skeleton } from "@kivobot/ui";
import { Lock } from "lucide-react";
import { useId, useState } from "react";
import { t } from "../../copy/en";
import { alwaysAsks, levelAllowed, splitTools } from "./catalog";
import { errorText } from "./data/source";
import type { ToolsLoad } from "./useApps";

/**
 * What bots can do with an app, in two groups, "Can read" and "Can change" (master plan
 * 8.9), with a level for each tool: Always allow, Ask first, or Blocked (4.17). A tool that
 * sends mail or a message offers no Always allow, and says why.
 */
export function ToolLevelList(props: {
  app: AppInfo;
  load: ToolsLoad;
  readOnly: boolean;
  onLevel: (tool: string, level: AppToolLevel) => Promise<void>;
}) {
  const { load } = props;
  if (load.status === "loading") {
    return (
      <div role="status" className="flex flex-col gap-2" data-testid="tools-loading">
        <p className="text-small text-muted">{t("apps.tools.loading")}</p>
        <Skeleton className="h-10 w-full" />
        <Skeleton className="h-10 w-full" />
      </div>
    );
  }
  if (load.status === "error") {
    // An online app lists its tools only once it is connected.
    if (props.app.state === "not_connected" && props.app.kind === "online") {
      return (
        <p className="text-small text-muted" data-testid="tools-after-connect">
          {t("apps.tools.afterConnect", { name: props.app.name })}
        </p>
      );
    }
    return (
      <div role="alert" className="flex flex-col items-start gap-2" data-testid="tools-error">
        <p className="text-small text-danger">
          {t("apps.tools.loadFailed", { reason: load.error })}
        </p>
        <Button variant="secondary" onClick={load.retry}>
          {t("apps.retry")}
        </Button>
      </div>
    );
  }
  // Until an app is connected, the gateway may not know its tools yet.
  if (load.tools.length === 0 && props.app.state !== "connected") {
    return (
      <p className="text-small text-muted" data-testid="tools-after-connect">
        {t("apps.tools.afterConnect", { name: props.app.name })}
      </p>
    );
  }
  const { read, change } = splitTools(load.tools);
  return (
    <div className="flex flex-col gap-4" data-testid="tool-levels">
      <ToolGroup
        title={t("apps.tools.canRead")}
        empty={t("apps.tools.noneRead")}
        tools={read}
        {...props}
        testId="tools-read"
      />
      <ToolGroup
        title={t("apps.tools.canChange")}
        empty={t("apps.tools.noneChange")}
        tools={change}
        {...props}
        testId="tools-change"
      />
    </div>
  );
}

function ToolGroup(props: {
  title: string;
  empty: string;
  tools: AppToolInfo[];
  app: AppInfo;
  readOnly: boolean;
  onLevel: (tool: string, level: AppToolLevel) => Promise<void>;
  testId: string;
}) {
  const headingId = useId();
  return (
    <section aria-labelledby={headingId} className="flex flex-col gap-1" data-testid={props.testId}>
      <h4 id={headingId} className="text-caption font-medium text-muted">
        {props.title}
      </h4>
      {props.tools.length === 0 ? (
        <p className="text-small text-muted">{props.empty}</p>
      ) : (
        <ul className="flex flex-col">
          {props.tools.map((tool) => (
            <ToolRow
              key={tool.name}
              tool={tool}
              app={props.app}
              readOnly={props.readOnly}
              onLevel={props.onLevel}
            />
          ))}
        </ul>
      )}
    </section>
  );
}

function ToolRow(props: {
  tool: AppToolInfo;
  app: AppInfo;
  readOnly: boolean;
  onLevel: (tool: string, level: AppToolLevel) => Promise<void>;
}) {
  const { tool } = props;
  const name = useId();
  const noteId = useId();
  const [saving, setSaving] = useState<AppToolLevel | null>(null);
  const [error, setError] = useState<string | null>(null);
  const locked = alwaysAsks(tool);
  const title = tool.title || tool.name;
  const level = saving ?? tool.level;

  async function pick(next: AppToolLevel) {
    // A tool that always asks never takes Always allow, even if the radio is reached.
    if (next === tool.level || saving || !levelAllowed(tool, next)) return;
    setSaving(next);
    setError(null);
    try {
      await props.onLevel(tool.name, next);
    } catch (e) {
      setError(t("apps.tools.saveFailed", { reason: errorText(e) }));
    } finally {
      setSaving(null);
    }
  }

  return (
    <li
      className="flex flex-wrap items-start justify-between gap-x-4 gap-y-2 border-border border-b py-3 last:border-b-0"
      data-testid={`tool-${tool.name}`}
    >
      <div className="flex min-w-(--text-column-min) flex-1 flex-col">
        <span className="font-medium">{title}</span>
        {tool.description ? (
          <span className="text-small text-muted">{tool.description}</span>
        ) : null}
        {tool.effect === "unknown" ? (
          <span className="text-small text-muted">
            {t("apps.tools.unknownEffect", { name: props.app.name })}
          </span>
        ) : null}
        {locked ? (
          <span
            id={noteId}
            className="flex items-start gap-1 text-small text-muted"
            data-testid="tool-always-asks"
          >
            <Lock className="mt-0.5 size-3.5 shrink-0" strokeWidth={1.5} aria-hidden="true" />
            {t("apps.tools.alwaysAsks")}
          </span>
        ) : null}
        {error ? (
          <span role="alert" className="text-small text-danger">
            {error}
          </span>
        ) : null}
      </div>
      <fieldset
        className="m-0 flex shrink-0 rounded-control border-0 bg-surface-2 p-0.5"
        disabled={props.readOnly}
        {...(locked ? { "aria-describedby": noteId } : {})}
      >
        <legend className="sr-only">{t("apps.tools.levelLabel", { tool: title })}</legend>
        {APP_TOOL_LEVELS.map((value) => {
          const off = !levelAllowed(tool, value);
          const on = level === value;
          return (
            <label
              key={value}
              title={t(`apps.tools.levelHelp.${value}`)}
              className={cn(
                "relative flex h-8 items-center rounded-control px-2.5 text-small whitespace-nowrap",
                "has-focus-visible:outline-2 has-focus-visible:outline-accent",
                on ? "bg-surface-3 font-medium text-fg" : "text-muted",
                off || props.readOnly
                  ? "cursor-not-allowed opacity-50"
                  : "cursor-pointer hover:text-fg",
              )}
            >
              <input
                type="radio"
                name={name}
                value={value}
                checked={on}
                disabled={off}
                onChange={() => void pick(value)}
                className="sr-only"
                data-testid={`level-${tool.name}-${value}`}
              />
              {t(`apps.tools.level.${value}`)}
            </label>
          );
        })}
      </fieldset>
    </li>
  );
}
