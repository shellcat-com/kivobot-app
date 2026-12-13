import { type Connection, PROVIDER_LAUNCH_LIMITS } from "@kivobot/contracts";
import { Badge, Button, IconButton, Input } from "@kivobot/ui";
import { KeyRound, Trash2 } from "lucide-react";
import { type FormEvent, useCallback, useEffect, useId, useState } from "react";
import { call } from "../../client/rpc";
import { t } from "../../copy/en";
import { openUpdates } from "../updates/store";
import { joinArgs, splitArgs } from "./install";
import { providerName } from "./status";

// T40: a provider's version with its Update button (T51), and its launch settings: arguments,
// a custom agent's working folder, and variables kept in the Keychain. A saved value never
// comes back from the daemon, so this screen can only show names.

/** "1.20.0" is newer than "1.19.5". Numbers only; a suffix counts as older. */
export function isNewer(latest: string, installed: string): boolean {
  const parse = (v: string) => {
    const [main = "", suffix] = v.split(/-(.+)/, 2);
    return { nums: main.split(".").map((n) => Number.parseInt(n, 10) || 0), suffix };
  };
  const a = parse(latest);
  const b = parse(installed);
  for (let i = 0; i < Math.max(a.nums.length, b.nums.length); i++) {
    const d = (a.nums[i] ?? 0) - (b.nums[i] ?? 0);
    if (d !== 0) return d > 0;
  }
  return !a.suffix && !!b.suffix;
}

/** Installed and newest version, and the update command to copy. */
export function ProviderVersion(props: { connection: Connection }) {
  const c = props.connection;
  const name = providerName(c);
  if (c.state === "not_installed" || c.binaryPath === null) return null;
  const latest = c.latestVersion ?? null;
  const newer = latest !== null && c.version !== null && isNewer(latest, c.version);
  return (
    <section
      className="flex flex-col gap-2"
      aria-label={t("providerSetup.version.title")}
      data-testid="provider-version"
    >
      <h4 className="text-body font-semibold">{t("providerSetup.version.title")}</h4>
      <div className="flex flex-wrap items-center gap-x-4 gap-y-1 text-small text-muted">
        {c.version ? (
          <span className="tabular-nums">
            {t("providerSetup.version.installed", { version: c.version })}
          </span>
        ) : null}
        {latest ? (
          <span className="tabular-nums">
            {t("providerSetup.version.latest", { version: latest })}
          </span>
        ) : null}
        {latest && c.version ? (
          newer ? (
            <span data-testid="update-available">
              <Badge>{t("providerSetup.version.updateAvailable")}</Badge>
            </span>
          ) : (
            <span>{t("providerSetup.version.upToDate")}</span>
          )
        ) : null}
      </div>
      {latest === null ? (
        <p className="text-small text-faint">{t("providerSetup.version.unknownLatest")}</p>
      ) : null}
      {newer || latest === null ? (
        c.updateCommand ? (
          // T51: the update runs in the Updates dialog, only on the user's click there.
          <div className="flex flex-wrap items-center gap-x-4 gap-y-2">
            <p className="min-w-0 flex-1 basis-60 text-small text-muted">
              {t("agentUpdates.providerHelp")}
            </p>
            <Button
              variant="secondary"
              data-testid="provider-update"
              onClick={() => openUpdates(c.preset ?? c.kind)}
            >
              {t("agentUpdates.providerButton")}
            </Button>
          </div>
        ) : (
          <p className="text-small text-muted">
            {t("providerSetup.version.noCommand", { provider: name })}
          </p>
        )
      ) : null}
    </section>
  );
}

function TextRow(props: {
  title: string;
  help: string;
  value: string;
  placeholder: string;
  disabled?: boolean;
  testId: string;
  onCommit: (value: string) => Promise<boolean>;
}) {
  const id = useId();
  const [draft, setDraft] = useState(props.value);
  useEffect(() => setDraft(props.value), [props.value]);
  const commit = () => {
    if (draft.trim() !== props.value) void props.onCommit(draft.trim());
  };
  return (
    <div className="flex flex-wrap items-center gap-x-6 gap-y-2 py-3">
      <span className="flex min-w-0 flex-1 basis-48 flex-col gap-0.5">
        <label htmlFor={id} className="text-body font-medium">
          {props.title}
        </label>
        <span id={`${id}-help`} className="text-small text-muted">
          {props.help}
        </span>
      </span>
      <Input
        id={id}
        aria-describedby={`${id}-help`}
        value={draft}
        placeholder={props.placeholder}
        disabled={props.disabled}
        onChange={(e) => setDraft(e.target.value)}
        onBlur={commit}
        onKeyDown={(e) => {
          if (e.key === "Enter") commit();
        }}
        className="w-64! font-code text-code"
        data-testid={props.testId}
      />
    </div>
  );
}

/** The names of the provider's variables, with a form to save one and a button to remove each. */
function Variables(props: { connection: Connection; disabled: boolean }) {
  const c = props.connection;
  const name = providerName(c);
  const [names, setNames] = useState<string[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [draftName, setDraftName] = useState("");
  const [draftValue, setDraftValue] = useState("");
  const [busy, setBusy] = useState(false);
  const nameId = useId();
  const valueId = useId();

  const load = useCallback(async () => {
    try {
      const res = await call("connections.env", { connectionId: c.id });
      setNames(res.names);
    } catch (e) {
      setError(
        t("providerSetup.launch.envLoadFailed", {
          reason: e instanceof Error ? e.message : String(e),
        }),
      );
      setNames([]);
    }
  }, [c.id]);

  useEffect(() => {
    if (!props.disabled) void load();
  }, [load, props.disabled]);

  const send = async (params: { set?: Record<string, string>; remove?: string[] }) => {
    setBusy(true);
    setError(null);
    try {
      const res = await call("connections.setEnv", { connectionId: c.id, ...params });
      setNames(res.names);
      return true;
    } catch (e) {
      setError(
        t("providerSetup.launch.envFailed", { reason: e instanceof Error ? e.message : String(e) }),
      );
      return false;
    } finally {
      setBusy(false);
    }
  };

  const submit = async (e: FormEvent) => {
    e.preventDefault();
    const key = draftName.trim();
    if (!key || !draftValue) return;
    // The value leaves this page once, and the field is emptied at once.
    const value = draftValue;
    setDraftValue("");
    if (await send({ set: { [key]: value } })) setDraftName("");
  };

  return (
    <div className="flex flex-col gap-3 py-3" data-testid="provider-env">
      <span className="flex flex-col gap-0.5">
        <span className="text-body font-medium">{t("providerSetup.launch.env")}</span>
        <span className="text-small text-muted">
          {t("providerSetup.launch.envHelp", { provider: name })}
        </span>
      </span>
      {names && names.length > 0 ? (
        <ul className="flex flex-col gap-1">
          {names.map((n) => (
            <li
              key={n}
              className="flex items-center gap-3 rounded-control bg-surface-2 py-1 pr-1 pl-3"
              data-testid="env-name"
            >
              <KeyRound
                className="size-4 shrink-0 text-muted"
                strokeWidth={1.5}
                aria-hidden="true"
              />
              <code className="min-w-0 flex-1 font-code text-code break-all">{n}</code>
              <span className="text-small text-faint">{t("providerSetup.launch.envSaved")}</span>
              <IconButton
                label={t("providerSetup.launch.envRemove", { name: n })}
                disabled={props.disabled || busy}
                onClick={() => void send({ remove: [n] })}
              >
                <Trash2 className="size-4" strokeWidth={1.5} aria-hidden="true" />
              </IconButton>
            </li>
          ))}
        </ul>
      ) : names ? (
        <p className="text-small text-faint">{t("providerSetup.launch.envNone")}</p>
      ) : null}
      <form className="flex flex-wrap items-end gap-2" onSubmit={(e) => void submit(e)}>
        <span className="flex min-w-40 flex-1 flex-col gap-1">
          <label htmlFor={nameId} className="text-caption text-muted">
            {t("providerSetup.launch.envName")}
          </label>
          <Input
            id={nameId}
            value={draftName}
            placeholder={t("providerSetup.launch.envNamePlaceholder")}
            autoComplete="off"
            spellCheck={false}
            disabled={props.disabled}
            onChange={(e) => setDraftName(e.target.value)}
            className="font-code text-code"
            data-testid="env-name-input"
          />
        </span>
        <span className="flex min-w-40 flex-1 flex-col gap-1">
          <label htmlFor={valueId} className="text-caption text-muted">
            {t("providerSetup.launch.envValue")}
          </label>
          <Input
            id={valueId}
            type="password"
            value={draftValue}
            maxLength={PROVIDER_LAUNCH_LIMITS.envValue}
            autoComplete="new-password"
            spellCheck={false}
            disabled={props.disabled}
            onChange={(e) => setDraftValue(e.target.value)}
            data-testid="env-value-input"
          />
        </span>
        <Button
          type="submit"
          variant="secondary"
          busy={busy}
          disabled={props.disabled || !draftName.trim() || !draftValue}
          data-testid="env-save"
        >
          {t("providerSetup.launch.envAdd")}
        </Button>
      </form>
      {error ? (
        <p role="alert" className="text-small text-danger">
          {error}
        </p>
      ) : null}
    </div>
  );
}

/** Launch arguments (ACP agents), a custom agent's working folder, and variables. */
export function ProviderLaunchSettings(props: {
  connection: Connection;
  disabled: boolean;
  onUpdate: (patch: { launchArgs?: string[]; workingFolder?: string | null }) => Promise<boolean>;
}) {
  const c = props.connection;
  const name = providerName(c);
  const acp = c.kind === "acp";
  return (
    <section
      className="flex flex-col gap-1"
      aria-label={t("providerSetup.launch.title")}
      data-testid="provider-launch"
    >
      <h4 className="text-body font-semibold">{t("providerSetup.launch.title")}</h4>
      <div className="flex flex-col divide-y divide-border">
        {acp ? (
          <TextRow
            title={t("providerSetup.launch.args")}
            help={t("providerSetup.launch.argsHelp", { provider: name })}
            value={joinArgs(c.launchArgs ?? [])}
            placeholder={t("providerSetup.launch.argsPlaceholder")}
            disabled={props.disabled}
            testId="launch-args"
            onCommit={(v) => props.onUpdate({ launchArgs: splitArgs(v) })}
          />
        ) : (
          <p className="py-3 text-small text-muted">
            {t("providerSetup.launch.argsNotAcp", { provider: name })}
          </p>
        )}
        {c.preset === "custom" ? (
          <TextRow
            title={t("providerSetup.launch.folder")}
            help={t("providerSetup.launch.folderHelp")}
            value={c.workingFolder ?? ""}
            placeholder={t("providerSetup.launch.folderPlaceholder")}
            disabled={props.disabled}
            testId="launch-folder"
            onCommit={(v) => props.onUpdate({ workingFolder: v === "" ? null : v })}
          />
        ) : null}
        <Variables connection={c} disabled={props.disabled} />
      </div>
    </section>
  );
}
