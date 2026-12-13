import type { Connection, SpendingLimits as Limits } from "@kivobot/contracts";
import { Input } from "@kivobot/ui";
import { useEffect, useId, useState } from "react";
import { t } from "../../copy/en";
import { useConnectionStatus, useConnections, useSettings, useUsage } from "../../hooks";
import { providerName } from "../connections/status";
import { SettingsGroupCard, SettingsRow } from "../settings/SettingsRow";
import { dollars, limitText, parseLimit } from "./money";

/** Providers whose cost counts: the ones billed per token. */
export function meteredProviders(connections: readonly Connection[]): Connection[] {
  return connections.filter((c) => c.billing === "api_key");
}

/** The providers map after one provider's limits change. Both empty removes the entry. */
export function withProvider(
  limits: Limits,
  id: string,
  next: { dailyUsd: number | null; monthlyUsd: number | null },
): Limits["providers"] {
  const { [id]: _old, ...rest } = limits.providers;
  return next.dailyUsd === null && next.monthlyUsd === null ? rest : { ...rest, [id]: next };
}

/** A dollar box that saves when it loses focus or on Enter. Empty means no limit. */
function LimitBox(props: {
  value: number | null;
  label: string;
  caption?: string;
  testId: string;
  disabled: boolean;
  onSave: (usd: number | null) => Promise<unknown>;
}) {
  const [draft, setDraft] = useState(limitText(props.value));
  const [status, setStatus] = useState<{ text: string; error: boolean } | null>(null);
  const id = useId();
  const statusId = useId();
  useEffect(() => setDraft(limitText(props.value)), [props.value]);
  const commit = async () => {
    const parsed = parseLimit(draft);
    if (parsed === "invalid") {
      setStatus({ text: t("spending.invalid"), error: true });
      return;
    }
    if (parsed === props.value) {
      setStatus(null);
      setDraft(limitText(parsed));
      return;
    }
    try {
      await props.onSave(parsed);
      setStatus({ text: t("spending.saved"), error: false });
    } catch (e) {
      setStatus({
        text: t("spending.failed", { reason: e instanceof Error ? e.message : String(e) }),
        error: true,
      });
    }
  };
  return (
    <div className="flex flex-col gap-1">
      {props.caption ? (
        <label htmlFor={id} className="text-caption text-muted">
          {props.caption}
        </label>
      ) : null}
      <div className="flex items-center gap-1">
        <span aria-hidden="true" className="text-muted">
          $
        </span>
        <Input
          id={id}
          inputMode="decimal"
          aria-label={props.label}
          aria-describedby={status ? statusId : undefined}
          invalid={status?.error ?? false}
          placeholder={t("spending.noLimit")}
          value={draft}
          disabled={props.disabled}
          data-testid={props.testId}
          className="w-28!"
          onChange={(e) => {
            setDraft(e.target.value);
            setStatus(null);
          }}
          onBlur={() => void commit()}
          onKeyDown={(e) => {
            if (e.key === "Enter") void commit();
          }}
        />
      </div>
      <p
        id={statusId}
        role={status?.error ? "alert" : undefined}
        aria-live="polite"
        className={status?.error ? "max-w-60 text-caption text-danger" : "text-caption text-muted"}
      >
        {status?.text ?? ""}
      </p>
    </div>
  );
}

/**
 * Settings → Usage → Spending limits (T39): a daily limit for all providers billed per token,
 * and a daily and a monthly limit for each of them. Plans and free models are not limited.
 */
export function SpendingLimits() {
  const { settings, save } = useSettings();
  const { connections } = useConnections();
  const { usage } = useUsage();
  const { connection } = useConnectionStatus();
  const offline = connection !== "open";
  const metered = meteredProviders(connections);
  const limits = settings?.spendingLimits ?? { dailyUsd: null, providers: {} };
  const spentOf = (id: string) =>
    usage?.connections.find((c) => c.connectionId === id)?.today.costUsd ?? 0;
  const spentAll = metered.reduce((sum, c) => sum + spentOf(c.id), 0);

  return (
    <SettingsGroupCard
      title={t("spending.title")}
      help={`${t("spending.help")} ${t("spending.noCost")}`}
    >
      <div data-testid="spending-limits" className="contents">
        {metered.length === 0 ? (
          <SettingsRow plain title={t("spending.none")} />
        ) : (
          <>
            <SettingsRow
              plain
              title={t("spending.overall")}
              help={t("spending.overallHelp", { spent: dollars(spentAll) })}
            >
              <LimitBox
                value={limits.dailyUsd}
                label={t("spending.overallLabel")}
                testId="spending-overall"
                disabled={offline}
                onSave={(dailyUsd) => save({ spendingLimits: { dailyUsd } })}
              />
            </SettingsRow>
            {metered.map((c) => {
              const name = providerName(c);
              const own = limits.providers[c.id] ?? { dailyUsd: null, monthlyUsd: null };
              const put = (next: typeof own) =>
                save({ spendingLimits: { providers: withProvider(limits, c.id, next) } });
              return (
                <SettingsRow
                  key={c.id}
                  plain
                  title={name}
                  help={t("spending.providerHelp", { spent: dollars(spentOf(c.id)) })}
                >
                  <div className="flex flex-wrap items-start gap-3">
                    <LimitBox
                      value={own.dailyUsd}
                      caption={t("spending.daily")}
                      label={t("spending.dailyLabel", { name })}
                      testId={`spending-daily-${c.id}`}
                      disabled={offline}
                      onSave={(dailyUsd) => put({ ...own, dailyUsd })}
                    />
                    <LimitBox
                      value={own.monthlyUsd}
                      caption={t("spending.monthly")}
                      label={t("spending.monthlyLabel", { name })}
                      testId={`spending-monthly-${c.id}`}
                      disabled={offline}
                      onSave={(monthlyUsd) => put({ ...own, monthlyUsd })}
                    />
                  </div>
                </SettingsRow>
              );
            })}
          </>
        )}
      </div>
    </SettingsGroupCard>
  );
}
