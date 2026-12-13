import { SETTINGS_LIMITS } from "@kivobot/contracts";
import { Button, cn, IconButton } from "@kivobot/ui";
import { ChevronRight, Gift, Plus, RefreshCw } from "lucide-react";
import { useEffect, useMemo, useState } from "react";
import { t } from "../../copy/en";
import { useConnectionStatus, useConnections } from "../../hooks";
import { NumberStepper } from "../settings/NumberStepper";
import { rowMatches } from "../settings/registry";
import { resetFor } from "../settings/reset";
import { SaveError } from "../settings/SaveError";
import {
  SettingsGroupCard,
  SettingsRow,
  settingsCardClass,
  useSettingsQuery,
} from "../settings/SettingsRow";
import { useSave } from "../settings/useSave";
import { ago } from "../shell/time";
import { AddProviderDialog } from "./AddProviderDialog";
import { useRefresh, useUpdateConnection } from "./actions";
import { FreeModelSetup } from "./FreeModelSetup";
import { InstallList } from "./InstallSteps";
import { ProviderDetail } from "./ProviderDetail";
import { ProviderRow } from "./ProviderRow";
import { clearWantedProvider, useWantedProvider } from "./selection";
import { clearWantedDialog, useWantedDialogName } from "./setup";
import { providerOrder } from "./status";

export const PROVIDERS_ROWS = [t("connections.title"), t("connections.checkInterval")];

/** "Checked 2m ago", ticking once a minute. */
function useCheckedLabel(times: Array<string | null>): string | null {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    const id = setInterval(() => setNow(Date.now()), 30_000);
    return () => clearInterval(id);
  }, []);
  const latest =
    times
      .filter((x): x is string => x !== null)
      .sort()
      .at(-1) ?? null;
  const when = ago(latest, now);
  return when ? t("connections.checked", { when }) : null;
}

function CheckIntervalRow() {
  const s = useSave();
  const range = SETTINGS_LIMITS.providerCheckSeconds;
  return (
    <SettingsRow
      title={t("connections.checkInterval")}
      help={t("connections.checkIntervalHelp")}
      {...resetFor(s, "providerCheckSeconds")}
      below={<SaveError error={s.error} onRetry={() => void s.retry()} />}
    >
      {({ controlId, helpId }) => (
        <NumberStepper
          id={controlId}
          describedBy={helpId}
          value={s.settings?.providerCheckSeconds ?? 300}
          min={range.min}
          max={range.max}
          step={60}
          unit={t("settings.unit.seconds")}
          disabled={s.readOnly}
          onCommit={(providerCheckSeconds) => void s.save({ providerCheckSeconds })}
        />
      )}
    </SettingsRow>
  );
}

/**
 * Providers (master plan 8.7): a header with Add, Refresh, and when it last checked; a
 * two-column card with the list on the left and the selected provider on the right; and
 * the check interval below.
 */
export function ProvidersPane() {
  const { connections } = useConnections();
  const { connection } = useConnectionStatus();
  const query = useSettingsQuery();
  const ordered = useMemo(() => [...connections].sort(providerOrder), [connections]);
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [adding, setAdding] = useState(false);
  const [addCustom, setAddCustom] = useState(false);
  const [freeSetup, setFreeSetup] = useState(false);
  // A dialog another feature asked for (setup.ts): the palette's "Set up a free model".
  const wantedDialog = useWantedDialogName();
  useEffect(() => {
    if (wantedDialog === "freeModel") setFreeSetup(true);
    if (wantedDialog === "addCustom") {
      setAddCustom(true);
      setAdding(true);
    }
    if (wantedDialog !== null) clearWantedDialog();
  }, [wantedDialog]);
  // A provider another feature asked for (selection.ts): select it once it is in the list.
  const wanted = useWantedProvider();
  useEffect(() => {
    if (wanted === null || !ordered.some((c) => c.id === wanted)) return;
    setSelectedId(wanted);
    clearWantedProvider();
  }, [wanted, ordered]);
  const { refresh, busy, error } = useRefresh();
  const toggle = useUpdateConnection();
  const checked = useCheckedLabel(ordered.map((c) => c.lastCheckedAt));
  // Programs KivoBot can use once installed sit folded below the rest (T40), so the list
  // starts with what is on this Mac, and so does the selection.
  const installed = ordered.filter((c) => c.state !== "not_installed");
  const missing = ordered.filter((c) => c.state === "not_installed");
  const selected = ordered.find((c) => c.id === selectedId) ?? installed[0] ?? ordered[0] ?? null;
  const [showMissing, setShowMissing] = useState(false);
  const missingOpen = showMissing || installed.length === 0 || selected?.state === "not_installed";
  const row = (c: (typeof ordered)[number]) => (
    <ProviderRow
      key={c.id}
      connection={c}
      selected={c.id === selected?.id}
      disabled={offline}
      onSelect={() => setSelectedId(c.id)}
      onToggle={(enabled) => void toggle.update({ id: c.id, enabled })}
    />
  );
  const offline = connection !== "open";
  const showCard = rowMatches(t("connections.title"), query);

  return (
    <div className="flex flex-col gap-6" data-testid="providers-pane">
      {showCard ? (
        <section className="flex flex-col gap-3" data-settings-row>
          <div className="flex flex-wrap items-center gap-2">
            {/* No title here: the sheet's header (or the search result's heading) already
                says Providers, and so does the region around the pane. A name here too would
                make two regions called Providers. */}
            <IconButton
              label={t("connections.add.open")}
              onClick={() => setAdding(true)}
              disabled={offline}
              disabledReason={t("connections.needsDaemon")}
              data-testid="providers-add"
            >
              <Plus className="size-4" strokeWidth={1.5} aria-hidden="true" />
            </IconButton>
            <Button
              variant="secondary"
              icon={<Gift className="size-4" strokeWidth={1.5} aria-hidden="true" />}
              disabled={offline}
              disabledReason={t("connections.needsDaemon")}
              onClick={() => setFreeSetup(true)}
              data-testid="providers-free-setup"
            >
              {t("providerSetup.free.open")}
            </Button>
            <div className="ml-auto flex items-center gap-2">
              <Button
                variant="text"
                busy={busy}
                disabled={offline}
                disabledReason={t("connections.needsDaemon")}
                icon={<RefreshCw className="size-4" strokeWidth={1.5} aria-hidden="true" />}
                onClick={() => void refresh()}
                data-testid="providers-refresh"
              >
                {t("connections.refresh")}
              </Button>
              {checked ? (
                <span className="text-small text-muted tabular-nums">{checked}</span>
              ) : null}
            </div>
          </div>
          {error ? (
            <p role="alert" className="text-small text-danger">
              {t("connections.refreshFailed", { reason: error })}
            </p>
          ) : null}
          {toggle.error ? (
            <p role="alert" className="text-small text-danger">
              {t("connections.couldNotSave", { reason: toggle.error })}
            </p>
          ) : null}
          {ordered.length === 0 ? (
            <div className={cn("flex flex-col gap-4 p-5", settingsCardClass)}>
              <p className="text-body font-medium">{t("connections.empty")}</p>
              <p className="text-small text-muted">{t("connections.emptyHelp")}</p>
              <InstallList onRefresh={() => void refresh()} refreshing={busy} />
            </div>
          ) : (
            <div className={cn("@container overflow-hidden", settingsCardClass)}>
              <div className="grid grid-cols-1 @split:grid-cols-[minmax(0,9fr)_minmax(0,11fr)]">
                <div className="flex flex-col border-border @split:border-r">
                  <ul aria-label={t("connections.listLabel")}>{installed.map(row)}</ul>
                  {missing.length > 0 ? (
                    <div className="border-b border-border">
                      <button
                        type="button"
                        aria-expanded={missingOpen}
                        onClick={() => setShowMissing(!missingOpen)}
                        disabled={installed.length === 0}
                        className="flex min-h-(--row-height) w-full items-center gap-2 px-4 py-2 text-left hover:bg-(--hover-wash) focus-visible:-outline-offset-2 disabled:cursor-default disabled:hover:bg-transparent"
                        data-testid="providers-missing-toggle"
                      >
                        <ChevronRight
                          className={cn(
                            "size-4 shrink-0 text-muted transition-transform duration-180 motion-reduce:transition-none",
                            missingOpen && "rotate-90",
                          )}
                          strokeWidth={1.5}
                          aria-hidden="true"
                        />
                        <span className="flex min-w-0 flex-col">
                          <span className="text-body font-medium">
                            {t("providerSetup.notInstalled", { n: missing.length })}
                          </span>
                          <span className="text-small text-muted">
                            {t("providerSetup.notInstalledHelp")}
                          </span>
                        </span>
                      </button>
                      {missingOpen ? (
                        <ul aria-label={t("providerSetup.notInstalled", { n: missing.length })}>
                          {missing.map(row)}
                        </ul>
                      ) : null}
                    </div>
                  ) : null}
                  <button
                    type="button"
                    onClick={() => setAdding(true)}
                    disabled={offline}
                    // The card clips what leaves it, so the focus ring is drawn inside the row.
                    className="flex h-(--row-height) items-center gap-3 px-4 text-left text-body text-muted hover:bg-(--hover-wash) hover:text-fg focus-visible:-outline-offset-2 disabled:opacity-50"
                  >
                    <Plus className="size-4" strokeWidth={1.5} aria-hidden="true" />
                    {t("connections.add.open")}
                  </button>
                </div>
                {selected ? (
                  <div className="border-t border-border @split:border-t-0">
                    <ProviderDetail
                      key={selected.id}
                      connection={selected}
                      onRefresh={() => void refresh()}
                      refreshing={busy}
                    />
                  </div>
                ) : null}
              </div>
            </div>
          )}
        </section>
      ) : null}
      <SettingsGroupCard title={t("connections.advanced")}>
        <CheckIntervalRow />
      </SettingsGroupCard>
      <AddProviderDialog
        open={adding}
        onOpenChange={(open) => {
          setAdding(open);
          if (!open) setAddCustom(false);
        }}
        onAdded={setSelectedId}
        startCustom={addCustom}
      />
      <FreeModelSetup open={freeSetup} onOpenChange={setFreeSetup} />
    </div>
  );
}
