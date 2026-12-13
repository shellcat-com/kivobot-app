import type { Bot, Connection } from "@kivobot/contracts";
import { Skeleton, Switch } from "@kivobot/ui";
import { useEffect, useId, useRef, useState } from "react";
import { t } from "../../copy/en";
import { isReady, useBots, useConnections } from "../../hooks";
import { statusLine, useModels } from "../connections";
import type { DetailsSlotProps } from "../panels";
import { useShell } from "../shell";
import { useLastJob } from "./hooks";
import { helperName, type JobModelRow, modelView, providerName, usageText } from "./words";

function useSaveBot(bot: Bot) {
  const { update } = useBots();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const save = async (patch: {
    helpersAllowed?: boolean;
    helperConnectionIds?: string[] | null;
  }) => {
    setBusy(true);
    setError(null);
    try {
      await update({ id: bot.id, ...patch });
    } catch (e) {
      setError(
        t("helpers.settings.couldNotSave", { reason: e instanceof Error ? e.message : String(e) }),
      );
    } finally {
      setBusy(false);
    }
  };
  return { busy, error, save };
}

function SwitchRow(props: {
  label: string;
  help?: string;
  checked: boolean;
  disabled: boolean;
  onChange: (checked: boolean) => void;
  testId?: string;
  switchRef?: React.Ref<HTMLButtonElement>;
}) {
  const labelId = useId();
  const helpId = useId();
  return (
    <div className="flex min-h-8 items-center justify-between gap-3">
      <span className="flex min-w-0 flex-col">
        <span id={labelId} className="text-body">
          {props.label}
        </span>
        {props.help ? (
          <span id={helpId} className="text-small text-muted">
            {props.help}
          </span>
        ) : null}
      </span>
      <Switch
        ref={props.switchRef}
        aria-labelledby={labelId}
        checked={props.checked}
        disabled={props.disabled}
        onCheckedChange={props.onChange}
        data-testid={props.testId}
        {...(props.help ? { "aria-describedby": helpId } : {})}
      />
    </div>
  );
}

/** One row of "Last job": a model that worked on it, and its usage. */
function JobRow(props: { row: JobModelRow; bot: Bot; connections: Record<string, Connection> }) {
  const { row } = props;
  const connection = props.connections[row.connectionId];
  const { models } = useModels(connection ? row.connectionId : null);
  const provider = connection ? providerName(connection) : row.connectionId;
  const name = helperName(provider, modelView(row.model, models).label);
  return (
    <li className="flex flex-col rounded-card bg-surface-2 px-3 py-2" data-testid="last-job-row">
      <span className="flex flex-wrap items-baseline justify-between gap-x-2">
        <span className="text-body font-medium">{name}</span>
        <span className="text-caption text-muted">
          {row.own
            ? t("helpers.settings.botRow", { bot: props.bot.name })
            : t("helpers.settings.helperRow")}
        </span>
      </span>
      <span className="text-small text-muted tabular-nums">
        {usageText(row.usage) ?? t("helpers.settings.usageNone")}
      </span>
    </li>
  );
}

function LastJob(props: { bot: Bot }) {
  const job = useLastJob(props.bot);
  const { byId } = useConnections();
  return (
    <div className="flex flex-col gap-2" data-testid="last-job-part">
      <h4 className="text-caption font-medium text-muted">{t("helpers.settings.lastJob")}</h4>
      {job.status === "none" ? (
        <p className="text-small text-muted">{t("helpers.settings.lastJobNone")}</p>
      ) : job.status === "loading" ? (
        <div aria-busy="true">
          <span className="sr-only">{t("helpers.settings.lastJobLoading")}</span>
          <Skeleton className="h-12 rounded-card" />
        </div>
      ) : job.status === "error" ? (
        <p className="text-small text-danger" role="alert">
          {t("helpers.settings.lastJobError", { reason: job.error ?? "" })}
        </p>
      ) : (
        <ul className="flex flex-col gap-2" data-testid="last-job">
          {job.rows.map((row) => (
            <JobRow key={row.key} row={row} bot={props.bot} connections={byId} />
          ))}
        </ul>
      )}
    </div>
  );
}

/**
 * The "Helpers" part of a bot's details (master plan 4.20 and 8.12): the Helpers switch, the
 * providers its helpers may use (All providers by default), and the models that worked on the
 * last job with their usage.
 */
export function BotHelpersSettings({ bot, readOnly }: DetailsSlotProps) {
  const { connections } = useConnections();
  const { busy, error, save } = useSaveBot(bot);
  const section = useShell((s) => s.panelSection);
  const switchRef = useRef<HTMLButtonElement>(null);
  const disabled = readOnly || busy;
  const all = bot.helperConnectionIds === null;

  // "Open details" from the second-opinion list brings this part into view.
  useEffect(() => {
    if (section !== "helpers") return;
    switchRef.current?.scrollIntoView({ block: "center" });
    switchRef.current?.focus({ preventScroll: true });
    useShell.setState({ panelSection: null });
  }, [section]);

  const setProvider = (id: string, on: boolean) => {
    const current = bot.helperConnectionIds ?? connections.map((c) => c.id);
    const next = on ? [...new Set([...current, id])] : current.filter((x) => x !== id);
    void save({ helperConnectionIds: next });
  };

  return (
    <div className="flex flex-col gap-4" data-testid="bot-helpers-settings">
      <SwitchRow
        label={t("helpers.settings.switchLabel")}
        help={
          bot.helpersAllowed
            ? t("helpers.settings.switchHelp", { bot: bot.name })
            : t("helpers.settings.offHelp", { bot: bot.name })
        }
        checked={bot.helpersAllowed}
        disabled={disabled}
        onChange={(on) => void save({ helpersAllowed: on })}
        testId="helpers-switch"
        switchRef={switchRef}
      />
      {bot.helpersAllowed ? (
        <fieldset className="flex flex-col gap-2" data-testid="helper-providers">
          <legend className="pb-2 text-caption font-medium text-muted">
            {t("helpers.settings.providers")}
          </legend>
          <SwitchRow
            label={t("helpers.settings.allProviders")}
            help={t("helpers.settings.allProvidersHelp")}
            checked={all}
            disabled={disabled}
            testId="helpers-all-providers"
            onChange={(on) =>
              void save({ helperConnectionIds: on ? null : connections.map((c) => c.id) })
            }
          />
          {all
            ? null
            : connections.map((c) => (
                <SwitchRow
                  key={c.id}
                  label={
                    isReady(c)
                      ? providerName(c)
                      : t("helpers.settings.notReady", {
                          provider: providerName(c),
                          state: statusLine(c, { short: true }),
                        })
                  }
                  checked={bot.helperConnectionIds?.includes(c.id) ?? true}
                  disabled={disabled}
                  testId={`helpers-provider-${c.id}`}
                  onChange={(on) => setProvider(c.id, on)}
                />
              ))}
        </fieldset>
      ) : null}
      {readOnly ? <p className="text-small text-muted">{t("helpers.settings.readOnly")}</p> : null}
      {error ? (
        <p className="text-small text-danger" role="alert">
          {error}
        </p>
      ) : null}
      <LastJob bot={bot} />
    </div>
  );
}
