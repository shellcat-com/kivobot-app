import type { DataPath } from "@kivobot/contracts";
import { Button, Select, Skeleton } from "@kivobot/ui";
import { Check, Copy } from "lucide-react";
import { useCallback, useEffect, useState } from "react";
import { create } from "zustand";
import { call } from "../../client/rpc";
import { t } from "../../copy/en";
import { useBots, useConnectionStatus } from "../../hooks";
import { useGroups } from "../groups/hooks";
import { RecentChanges } from "../undo/RecentChanges";
import { SettingsGroupCard, SettingsRow } from "./SettingsRow";

/** Row titles, for the search box. */
export const DATA_ROWS = [
  t("dataPane.kind.data"),
  t("dataPane.kind.database"),
  t("dataPane.kind.workspaces"),
  t("dataPane.kind.logs"),
  t("dataPane.kind.appIcons"),
  t("dataPane.bot"),
  t("dataPane.export"),
  t("dataPane.clear"),
  t("dataPane.groupHistory"),
];

/** 0 B, 12 KB, 3.4 MB, 1.2 GB. */
export function sizeText(bytes: number | null, locale?: string): string {
  if (bytes === null) return t("dataPane.sizeUnknown");
  const units = ["B", "KB", "MB", "GB", "TB"];
  let n = bytes;
  let unit = 0;
  while (n >= 1024 && unit < units.length - 1) {
    n /= 1024;
    unit += 1;
  }
  const digits = unit === 0 || n >= 10 ? 0 : 1;
  return `${new Intl.NumberFormat(locale, { maximumFractionDigits: digits }).format(n)} ${units[unit]}`;
}

/** Turns base64 into bytes and hands the file to the browser to save. */
export function saveFile(fileName: string, base64: string): void {
  const raw = atob(base64);
  const bytes = new Uint8Array(raw.length);
  for (let i = 0; i < raw.length; i++) bytes[i] = raw.charCodeAt(i);
  const url = URL.createObjectURL(new Blob([bytes], { type: "application/zip" }));
  const a = document.createElement("a");
  a.href = url;
  a.download = fileName;
  document.body.append(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 10_000);
}

function PathRow(props: { path: DataPath }) {
  const { path } = props;
  const name = t(`dataPane.kind.${path.kind}`);
  const [copied, setCopied] = useState<"yes" | "failed" | null>(null);
  useEffect(() => {
    if (copied !== "yes") return;
    const timer = setTimeout(() => setCopied(null), 2_000);
    return () => clearTimeout(timer);
  }, [copied]);
  return (
    <SettingsRow
      plain
      title={name}
      help={
        <span className="flex flex-col gap-0.5">
          <span>{t(`dataPane.kindHelp.${path.kind}`)}</span>
          <code
            className="break-all font-code text-code text-fg"
            data-testid={`data-path-${path.kind}`}
          >
            {path.path}
          </code>
        </span>
      }
      below={
        copied === "failed" ? (
          <p role="alert" className="text-small text-danger">
            {t("dataPane.copyFailed")}
          </p>
        ) : null
      }
    >
      <span
        className="min-w-16 text-right text-caption text-muted tabular-nums"
        data-testid={`data-size-${path.kind}`}
      >
        {sizeText(path.bytes)}
      </span>
      <Button
        variant="secondary"
        aria-label={t("dataPane.copyLabel", { name })}
        onClick={async () => {
          try {
            await navigator.clipboard.writeText(path.path);
            setCopied("yes");
          } catch {
            setCopied("failed");
          }
        }}
      >
        {copied === "yes" ? (
          <Check className="size-4" strokeWidth={1.5} aria-hidden="true" />
        ) : (
          <Copy className="size-4" strokeWidth={1.5} aria-hidden="true" />
        )}
        <span aria-live="polite">
          {copied === "yes" ? t("dataPane.copied") : t("dataPane.copy")}
        </span>
      </Button>
    </SettingsRow>
  );
}

function PathsCard() {
  const { connection } = useConnectionStatus();
  const [paths, setPaths] = useState<DataPath[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const load = useCallback(() => {
    setError(null);
    call("data.paths", {}).then(
      (r) => setPaths(r.paths),
      (e: unknown) => setError(e instanceof Error ? e.message : String(e)),
    );
  }, []);
  useEffect(() => {
    if (connection === "open") load();
  }, [connection, load]);
  return (
    <SettingsGroupCard title={t("dataPane.where")} help={t("dataPane.whereHelp")}>
      {error ? (
        <SettingsRow
          plain
          title={t("dataPane.kind.data")}
          help={
            <span role="alert" className="text-danger">
              {t("dataPane.failed", { reason: error })}
            </span>
          }
        >
          <Button variant="text" onClick={load}>
            {t("dataPane.retry")}
          </Button>
        </SettingsRow>
      ) : paths === null ? (
        <SettingsRow plain title={t("dataPane.kind.data")} help={<Skeleton className="h-4 w-64" />}>
          <span className="sr-only">{t("dataPane.loading")}</span>
        </SettingsRow>
      ) : (
        paths.map((p) => <PathRow key={p.kind} path={p} />)
      )}
    </SettingsGroupCard>
  );
}

interface Cleared {
  botId: string;
  name: string;
  until: number;
}

/**
 * The chats cleared in the last 10 seconds, one Undo per bot. Kept outside the pane, so
 * closing Settings and opening it again still offers Undo.
 */
export const useCleared = create<{ byBot: Record<string, Cleared> }>()(() => ({ byBot: {} }));

export function offerUndo(cleared: Cleared): void {
  useCleared.setState((st) => ({ byBot: { ...st.byBot, [cleared.botId]: cleared } }));
}

export function dropUndo(botId: string): void {
  useCleared.setState((st) => {
    const { [botId]: _gone, ...rest } = st.byBot;
    return { byBot: rest };
  });
}

/** Seconds left until `until`, kept current once a second. */
function useSecondsLeft(until: number | null): number {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    if (until === null) return;
    setNow(Date.now());
    const timer = setInterval(() => setNow(Date.now()), 250);
    return () => clearInterval(timer);
  }, [until]);
  return until === null ? 0 : Math.max(0, Math.ceil((until - now) / 1000));
}

function HistoryCard() {
  const { bots } = useBots();
  const { connection } = useConnectionStatus();
  const offline = connection !== "open";
  const [botId, setBotId] = useState<string | null>(() => bots[0]?.id ?? null);
  const bot = bots.find((b) => b.id === botId) ?? null;
  useEffect(() => {
    if (!bot && bots[0]) setBotId(bots[0].id);
  }, [bot, bots]);
  const [busy, setBusy] = useState<"export" | "clear" | "undo" | null>(null);
  const [message, setMessage] = useState<{ text: string; error: boolean } | null>(null);
  const cleared = useCleared((st) => (botId === null ? undefined : st.byBot[botId])) ?? null;
  const left = useSecondsLeft(cleared?.until ?? null);
  useEffect(() => {
    if (cleared && left === 0) dropUndo(cleared.botId);
  }, [cleared, left]);

  const fail = (key: "exportFailed" | "clearFailed" | "undoFailed", e: unknown) =>
    setMessage({
      text: t(`dataPane.${key}`, { reason: e instanceof Error ? e.message : String(e) }),
      error: true,
    });

  if (bots.length === 0) {
    return (
      <SettingsGroupCard title={t("dataPane.history")} help={t("dataPane.historyHelp")}>
        <SettingsRow plain title={t("dataPane.bot")} help={t("dataPane.noBots")} />
      </SettingsGroupCard>
    );
  }

  return (
    <SettingsGroupCard title={t("dataPane.history")} help={t("dataPane.historyHelp")}>
      <SettingsRow title={t("dataPane.bot")}>
        {({ controlId }) => (
          <Select
            id={controlId}
            value={botId ?? undefined}
            placeholder={t("dataPane.pickBot")}
            onValueChange={(id) => {
              setBotId(id);
              setMessage(null);
            }}
            options={bots.map((b) => ({ value: b.id, label: b.name }))}
            className="w-56!"
          />
        )}
      </SettingsRow>
      <SettingsRow plain title={t("dataPane.export")} help={t("dataPane.exportHelp")}>
        <Button
          variant="secondary"
          busy={busy === "export"}
          disabled={!bot || offline || busy !== null}
          data-testid="data-export"
          onClick={async () => {
            if (!bot) return;
            setBusy("export");
            setMessage(null);
            try {
              const r = await call("data.exportBot", { botId: bot.id });
              saveFile(r.fileName, r.zipBase64);
              setMessage({ text: t("dataPane.exported", { file: r.fileName }), error: false });
            } catch (e) {
              fail("exportFailed", e);
            } finally {
              setBusy(null);
            }
          }}
        >
          {t("dataPane.export")}
        </Button>
      </SettingsRow>
      <SettingsRow
        plain
        title={t("dataPane.clear")}
        help={t("dataPane.clearHelp", { name: bot?.name ?? "" })}
        below={
          <div aria-live="polite" className="flex flex-col gap-1 empty:hidden">
            {cleared ? (
              <div
                className="flex flex-wrap items-center gap-2 text-small"
                data-testid="data-cleared"
              >
                <span className="min-w-0 flex-1">
                  {t("dataPane.cleared", { name: cleared.name })}
                </span>
                <Button
                  variant="secondary"
                  busy={busy === "undo"}
                  data-testid="data-undo"
                  onClick={async () => {
                    const { botId: id, name } = cleared;
                    setBusy("undo");
                    try {
                      const r = await call("data.clearHistory", { botId: id, undo: true });
                      dropUndo(id);
                      setMessage(
                        r.count > 0
                          ? { text: t("dataPane.undone", { name }), error: false }
                          : { text: t("dataPane.undoLate", { name }), error: true },
                      );
                    } catch (e) {
                      fail("undoFailed", e);
                    } finally {
                      setBusy(null);
                    }
                  }}
                >
                  {t("dataPane.undoIn", { seconds: left })}
                </Button>
              </div>
            ) : null}
            {message ? (
              <p
                role={message.error ? "alert" : undefined}
                className={message.error ? "text-small text-danger" : "text-small text-muted"}
                data-testid="data-message"
              >
                {message.text}
              </p>
            ) : null}
          </div>
        }
      >
        <Button
          variant="danger"
          busy={busy === "clear"}
          disabled={!bot || offline || busy !== null}
          data-testid="data-clear"
          onClick={async () => {
            if (!bot) return;
            setBusy("clear");
            setMessage(null);
            try {
              const r = await call("data.clearHistory", { botId: bot.id });
              if (r.undoUntil === null) {
                setMessage({
                  text: t("dataPane.clearedNothing", { name: bot.name }),
                  error: false,
                });
              } else {
                offerUndo({ botId: bot.id, name: bot.name, until: Date.parse(r.undoUntil) - 300 });
              }
            } catch (e) {
              fail("clearFailed", e);
            } finally {
              setBusy(null);
            }
          }}
        >
          {t("dataPane.clear")}
        </Button>
      </SettingsRow>
    </SettingsGroupCard>
  );
}

/** One group's chat as a zip (T46). Shown once there is a group. */
function GroupHistoryCard() {
  const { groups } = useGroups();
  const { connection } = useConnectionStatus();
  const offline = connection !== "open";
  const [groupId, setGroupId] = useState<string | null>(null);
  const group = groups.find((g) => g.id === groupId) ?? groups[0] ?? null;
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState<{ text: string; error: boolean } | null>(null);
  if (groups.length === 0) return null;
  return (
    <SettingsGroupCard title={t("dataPane.groupHistory")} help={t("dataPane.groupHistoryHelp")}>
      <SettingsRow title={t("dataPane.group")}>
        {({ controlId }) => (
          <Select
            id={controlId}
            value={group?.id}
            placeholder={t("dataPane.pickGroup")}
            onValueChange={(id) => {
              setGroupId(id);
              setMessage(null);
            }}
            options={groups.map((g) => ({ value: g.id, label: g.name }))}
            className="w-56!"
          />
        )}
      </SettingsRow>
      <SettingsRow
        plain
        title={t("dataPane.export")}
        help={t("dataPane.exportHelp")}
        below={
          message ? (
            <p
              role={message.error ? "alert" : undefined}
              className={message.error ? "text-small text-danger" : "text-small text-muted"}
              data-testid="data-group-message"
            >
              {message.text}
            </p>
          ) : null
        }
      >
        <Button
          variant="secondary"
          busy={busy}
          disabled={!group || offline || busy}
          data-testid="data-export-group"
          onClick={async () => {
            if (!group) return;
            setBusy(true);
            setMessage(null);
            try {
              const r = await call("data.exportGroup", { groupId: group.id });
              saveFile(r.fileName, r.zipBase64);
              setMessage({ text: t("dataPane.exported", { file: r.fileName }), error: false });
            } catch (e) {
              setMessage({
                text: t("dataPane.exportFailed", {
                  reason: e instanceof Error ? e.message : String(e),
                }),
                error: true,
              });
            } finally {
              setBusy(false);
            }
          }}
        >
          {t("dataPane.export")}
        </Button>
      </SettingsRow>
    </SettingsGroupCard>
  );
}

/**
 * Data: where things live and how big they are, then one bot's chat (export or clear), then
 * one group's chat (export).
 */
export function DataPane() {
  return (
    <div className="flex flex-col gap-6">
      <PathsCard />
      <HistoryCard />
      <GroupHistoryCard />
      <RecentChanges />
    </div>
  );
}
