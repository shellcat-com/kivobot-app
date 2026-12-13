import type { DoctorReport } from "@kivobot/contracts";
import { Button, Skeleton } from "@kivobot/ui";
import { useCallback, useEffect, useState } from "react";
import { call } from "../../client/rpc";
import { t } from "../../copy/en";
import { useConnectionStatus } from "../../hooks";
import { SettingsGroupCard, SettingsRow } from "./SettingsRow";

/** `app.doctor`, loaded when the pane opens and on Check again. */
export function useDoctor() {
  const { connection } = useConnectionStatus();
  const [report, setReport] = useState<DoctorReport | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);
  const load = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      setReport(await call("app.doctor", {}));
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    } finally {
      setLoading(false);
    }
  }, []);
  const online = connection === "open";
  useEffect(() => {
    if (online) void load();
  }, [online, load]);
  return { report, error, loading, reload: load };
}

function size(bytes: number | null): string {
  if (bytes === null) return t("settings.diagnostics.unknown");
  if (bytes < 1024 * 1024)
    return t("settings.diagnostics.kb", { n: Math.max(1, Math.round(bytes / 1024)) });
  return t("settings.diagnostics.mb", { n: (bytes / 1024 / 1024).toFixed(1) });
}

function Value(props: { children: string; code?: boolean }) {
  return (
    <span
      className={
        props.code
          ? "max-w-80 truncate font-code text-code text-muted"
          : "max-w-80 truncate text-body text-muted tabular-nums"
      }
      title={props.children}
    >
      {props.children}
    </span>
  );
}

export const DIAGNOSTICS_ROWS = [
  t("settings.diagnostics.version"),
  t("settings.diagnostics.system"),
  t("settings.diagnostics.memory"),
  t("settings.diagnostics.dataFolder"),
  t("settings.diagnostics.database"),
  t("settings.diagnostics.logs"),
  t("settings.diagnostics.runs"),
  t("settings.diagnostics.engines"),
];

/** What KivoBot knows about this Mac and itself, for a bug report. */
export function SystemInfo() {
  const { report, error, loading, reload } = useDoctor();
  if (error) {
    return (
      <div
        role="alert"
        className="flex items-center gap-2 rounded-card bg-surface-2 p-4 text-small text-danger"
      >
        <span className="flex-1">{t("settings.diagnostics.failed", { reason: error })}</span>
        <Button variant="text" onClick={() => void reload()}>
          {t("settings.retry")}
        </Button>
      </div>
    );
  }
  if (!report) {
    return (
      <div className="flex flex-col gap-2" aria-busy="true">
        <span className="sr-only">{t("settings.diagnostics.loading")}</span>
        {[0, 1, 2, 3].map((i) => (
          <Skeleton key={i} className="h-12" />
        ))}
      </div>
    );
  }
  const r = report;
  return (
    <div className="flex flex-col gap-6">
      <SettingsGroupCard
        title={t("settings.diagnostics.thisMac")}
        actions={
          <Button variant="text" busy={loading} onClick={() => void reload()}>
            {t("settings.diagnostics.checkAgain")}
          </Button>
        }
      >
        <SettingsRow plain title={t("settings.diagnostics.version")}>
          <Value>
            {t("settings.diagnostics.versionValue", {
              version: r.app.version,
              protocol: r.app.protocol,
            })}
          </Value>
        </SettingsRow>
        <SettingsRow plain title={t("settings.diagnostics.system")}>
          <Value>{`${r.runtime.os}, ${r.runtime.arch}, Bun ${r.runtime.bun}`}</Value>
        </SettingsRow>
        <SettingsRow plain title={t("settings.diagnostics.memory")}>
          <Value>
            {r.memory.freeMb === null
              ? t("settings.diagnostics.memoryTotal", {
                  total: Math.round(r.memory.totalMb / 1024),
                })
              : t("settings.diagnostics.memoryValue", {
                  free: (r.memory.freeMb / 1024).toFixed(1),
                  total: Math.round(r.memory.totalMb / 1024),
                })}
          </Value>
        </SettingsRow>
      </SettingsGroupCard>
      <SettingsGroupCard title={t("settings.diagnostics.storage")}>
        <SettingsRow plain title={t("settings.diagnostics.dataFolder")}>
          <Value code>{r.paths.dataDir}</Value>
        </SettingsRow>
        <SettingsRow plain title={t("settings.diagnostics.database")}>
          <Value>
            {r.database.ok
              ? t("settings.diagnostics.databaseOk", { size: size(r.database.sizeBytes) })
              : t("settings.diagnostics.databaseBad")}
          </Value>
        </SettingsRow>
        <SettingsRow plain title={t("settings.diagnostics.logs")}>
          <Value code>{r.paths.logs}</Value>
        </SettingsRow>
      </SettingsGroupCard>
      <SettingsGroupCard title={t("settings.diagnostics.work")}>
        <SettingsRow plain title={t("settings.diagnostics.runs")}>
          <Value>
            {t(
              r.queue.paused ? "settings.diagnostics.runsPaused" : "settings.diagnostics.runsValue",
              {
                active: r.queue.active,
                queued: r.queue.queued,
                max: r.queue.maxConcurrent,
              },
            )}
          </Value>
        </SettingsRow>
        <SettingsRow plain title={t("settings.diagnostics.engines")}>
          <Value>
            {r.processes.length === 0
              ? t("settings.diagnostics.noEngines")
              : r.processes
                  .map((p) =>
                    p.memoryMb === null ? `${p.pid}` : `${p.pid} (${Math.round(p.memoryMb)} MB)`,
                  )
                  .join(", ")}
          </Value>
        </SettingsRow>
        {r.connections.map((c) => (
          <SettingsRow key={c.id} plain title={c.label}>
            <Value>
              {[c.version, t(`settings.diagnostics.state.${c.state}`)].filter(Boolean).join(", ")}
            </Value>
          </SettingsRow>
        ))}
      </SettingsGroupCard>
    </div>
  );
}
