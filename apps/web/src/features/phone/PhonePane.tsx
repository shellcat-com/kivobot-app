import { Button, Select, StatusDot, Switch } from "@kivobot/ui";
import { useCallback, useEffect, useState } from "react";
import { t } from "../../copy/en";
import { SettingsGroupCard, SettingsRow } from "../settings/SettingsRow";
import { ago } from "../shell/time";
import {
  fingerprintLines,
  type PhoneAccess,
  type PhoneDevice,
  PhoneRequestError,
  type PhoneStatus,
  phoneApi,
  spacedCode,
} from "./api";
import { QrCode } from "./QrCode";

// Settings → Phone (T54). Turn phone access on, show a pairing code and its QR code, and
// list the paired phones with Revoke. The pane asks the daemon again every two seconds
// while it is open, so a phone that just paired shows up and the code's time counts down.

/** Row titles, for the search box. */
export const PHONE_ROWS = [
  t("phone.access.switch"),
  t("phone.access.address"),
  t("phone.access.fingerprint"),
  t("phone.pair.title"),
  t("phone.devices.title"),
];

const POLL_MS = 2_000;

function reason(error: unknown): string {
  if (error instanceof PhoneRequestError) return error.message;
  return error instanceof Error ? error.message : String(error);
}

function usePhoneStatus() {
  const [status, setStatus] = useState<PhoneStatus | null>(null);
  const [error, setError] = useState<string | null>(null);
  const refresh = useCallback(async () => {
    try {
      setStatus(await phoneApi.status());
      setError(null);
    } catch (e) {
      setError(reason(e));
    }
  }, []);
  useEffect(() => {
    void refresh();
    const timer = setInterval(() => void refresh(), POLL_MS);
    return () => clearInterval(timer);
  }, [refresh]);
  return { status, setStatus, error, setError, refresh };
}

/** Seconds until `iso`, kept current once a second. */
function useSecondsUntil(iso: string | null): number {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    if (!iso) return;
    const timer = setInterval(() => setNow(Date.now()), 1_000);
    return () => clearInterval(timer);
  }, [iso]);
  return iso ? Math.max(0, Math.ceil((Date.parse(iso) - now) / 1000)) : 0;
}

function clock(seconds: number): string {
  const m = Math.floor(seconds / 60);
  const s = seconds % 60;
  return `${m}:${String(s).padStart(2, "0")}`;
}

export function Fingerprint(props: { value: string; testId?: string }) {
  return (
    <code className="block font-code text-code text-fg tabular-nums" data-testid={props.testId}>
      {fingerprintLines(props.value).map((line) => (
        <span key={line} className="block whitespace-nowrap">
          {line}
        </span>
      ))}
    </code>
  );
}

/** What the paused row says: not allowed here yet, or a network the Mac cannot name. */
export function pausedCopy(problem: PhoneStatus["networkProblem"]): {
  title: string;
  help: string;
  action: string | null;
} {
  if (problem === "unidentified") {
    return {
      title: t("phone.access.unidentified"),
      help: t("phone.access.unidentifiedHelp"),
      action: t("phone.access.tryAgain"),
    };
  }
  if (problem === "no_router") {
    return {
      title: t("phone.access.noRouter"),
      help: t("phone.access.noRouterHelp"),
      action: null,
    };
  }
  return {
    title: t("phone.access.paused"),
    help: t("phone.access.pausedHelp"),
    action: t("phone.access.allowHere"),
  };
}

/**
 * Turned on for another network: says so, with the button that allows this one. When the
 * Mac could not name this network, it says that, and the button tries again.
 */
function PausedRow(props: {
  problem: PhoneStatus["networkProblem"];
  onStatus: (s: PhoneStatus) => void;
}) {
  const copy = pausedCopy(props.problem);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const allow = async () => {
    setBusy(true);
    setError(null);
    try {
      props.onStatus(await phoneApi.allowNetwork());
    } catch (e) {
      setError(reason(e));
    } finally {
      setBusy(false);
    }
  };
  return (
    <SettingsRow
      plain
      title={copy.title}
      help={
        <span
          role="status"
          className="text-warning-ink"
          data-testid="phone-paused"
          data-problem={props.problem ?? "not_allowed"}
        >
          {copy.help}
        </span>
      }
      below={
        error ? (
          <p role="alert" className="text-small text-danger">
            {t("phone.access.allowFailed", { reason: error })}
          </p>
        ) : null
      }
    >
      {copy.action ? (
        <Button
          variant="secondary"
          busy={busy}
          data-testid="phone-allow-network"
          onClick={() => void allow()}
        >
          {copy.action}
        </Button>
      ) : null}
    </SettingsRow>
  );
}

function AccessCard(props: {
  status: PhoneStatus;
  busy: boolean;
  onToggle: (on: boolean) => void;
  onStatus: (s: PhoneStatus) => void;
  error: string | null;
}) {
  const { status } = props;
  const addressHelp =
    status.state === "on" && status.url ? (
      <span className="flex flex-col gap-0.5">
        <span>{t("phone.access.addressOn")}</span>
        <code className="break-all font-code text-code text-fg" data-testid="phone-url">
          {status.url}
        </code>
      </span>
    ) : status.state === "no_address" ? (
      <span role="status" className="text-warning-ink" data-testid="phone-no-address">
        {t("phone.access.noAddress")}
      </span>
    ) : status.state === "failed" ? (
      <span role="alert" className="text-danger" data-testid="phone-failed">
        {t("phone.access.failed")}
      </span>
    ) : null;
  return (
    <SettingsGroupCard title={t("phone.access.title")} help={t("phone.access.help")}>
      <SettingsRow
        title={t("phone.access.switch")}
        help={t("phone.access.switchHelp")}
        below={
          props.error ? (
            <p role="alert" className="text-small text-danger">
              {t("phone.access.saveFailed", { reason: props.error })}
            </p>
          ) : null
        }
      >
        {({ controlId, helpId }) => (
          <Switch
            id={controlId}
            aria-describedby={helpId}
            checked={status.enabled}
            disabled={props.busy}
            data-testid="phone-enabled"
            onCheckedChange={props.onToggle}
          />
        )}
      </SettingsRow>
      {status.enabled && status.state === "paused" ? (
        <PausedRow problem={status.networkProblem} onStatus={props.onStatus} />
      ) : status.enabled ? (
        <SettingsRow plain title={t("phone.access.address")} help={addressHelp} />
      ) : null}
      {status.enabled && status.fingerprint ? (
        <SettingsRow
          plain
          title={t("phone.access.fingerprint")}
          help={
            <span className="flex flex-col gap-1">
              <span>{t("phone.access.fingerprintHelp")}</span>
              <Fingerprint value={status.fingerprint} testId="phone-fingerprint" />
            </span>
          }
        />
      ) : null}
    </SettingsGroupCard>
  );
}

function PairCard(props: { status: PhoneStatus; onStatus: (s: PhoneStatus) => void }) {
  const { status } = props;
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const seconds = useSecondsUntil(status.codeExpiresAt);
  const code = status.code && seconds > 0 ? status.code : null;
  // For 10 seconds after turning on, the Mac makes no code: its notification comes first.
  const wait = useSecondsUntil(status.pairingReadyAt);

  const show = async () => {
    setBusy(true);
    setError(null);
    try {
      props.onStatus(await phoneApi.newCode());
    } catch (e) {
      setError(reason(e));
    } finally {
      setBusy(false);
    }
  };

  if (code && status.url) {
    const link = `${status.url}#pair=${code}`;
    return (
      <SettingsGroupCard title={t("phone.pair.title")} help={t("phone.pair.help")}>
        <div data-settings-row className="flex flex-wrap items-start gap-4 p-4">
          <QrCode value={link} label={t("phone.pair.qrLabel", { url: status.url })} />
          <div className="flex min-w-60 flex-1 basis-60 flex-col gap-3">
            <p className="text-small text-muted">{t("phone.pair.scan")}</p>
            <div className="flex flex-col gap-0.5">
              <span className="text-caption text-muted">{t("phone.pair.code")}</span>
              <span
                className="font-code text-[1.75rem] font-semibold leading-tight tracking-wider tabular-nums"
                data-testid="phone-code"
              >
                {spacedCode(code)}
              </span>
              <span className="text-caption text-muted tabular-nums" data-testid="phone-code-ends">
                {t("phone.pair.endsIn", { time: clock(seconds) })}
              </span>
            </div>
            <div className="flex flex-col gap-1">
              <span className="text-small font-medium">{t("phone.pair.stepsTitle")}</span>
              <ol className="list-decimal pl-5 text-small text-muted">
                <li>{t("phone.pair.step1")}</li>
                <li>{t("phone.pair.step2")}</li>
                <li>{t("phone.pair.step3")}</li>
              </ol>
            </div>
            <div>
              <Button
                variant="text"
                data-testid="phone-cancel-code"
                onClick={async () => props.onStatus(await phoneApi.cancelCode())}
              >
                {t("phone.pair.cancel")}
              </Button>
            </div>
          </div>
        </div>
      </SettingsGroupCard>
    );
  }

  return (
    <SettingsGroupCard title={t("phone.pair.title")} help={t("phone.pair.help")}>
      <SettingsRow
        plain
        title={t("phone.pair.title")}
        help={
          wait > 0 ? (
            <span data-testid="phone-code-wait">
              {t("phone.pair.waitHelp", { seconds: String(wait) })}
            </span>
          ) : (
            t("phone.pair.showHelp")
          )
        }
        below={
          error ? (
            <p role="alert" className="text-small text-danger">
              {t("phone.pair.newFailed", { reason: error })}
            </p>
          ) : null
        }
      >
        <Button
          variant="primary"
          busy={busy}
          disabled={wait > 0}
          data-testid="phone-show-code"
          onClick={() => void show()}
        >
          {t("phone.pair.show")}
        </Button>
      </SettingsRow>
    </SettingsGroupCard>
  );
}

function DeviceRow(props: { device: PhoneDevice; onStatus: (s: PhoneStatus) => void }) {
  const { device } = props;
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const paired = new Date(device.pairedAt).toLocaleDateString(undefined, {
    month: "short",
    day: "numeric",
  });
  const seen = device.lastSeenAt
    ? t("phone.devices.seen", { time: ago(device.lastSeenAt) ?? "" })
    : t("phone.devices.neverSeen");
  const run = async (action: () => Promise<PhoneStatus>) => {
    setBusy(true);
    setError(null);
    try {
      props.onStatus(await action());
    } catch (e) {
      setError(reason(e));
      setBusy(false);
    }
  };
  return (
    <SettingsRow
      plain
      title={device.name}
      help={
        <span
          className="flex flex-wrap items-center gap-x-2 gap-y-0.5"
          data-testid="phone-device-meta"
        >
          <StatusDot
            tone={device.online ? "success" : "neutral"}
            label={device.online ? t("phone.devices.online") : t("phone.devices.offline")}
          />
          <span aria-hidden="true">·</span>
          <span>
            {t("phone.devices.paired", { date: paired })}, {seen}
          </span>
        </span>
      }
      below={
        error ? (
          <p role="alert" className="text-small text-danger">
            {t("phone.devices.failed", { name: device.name, reason: error })}
          </p>
        ) : null
      }
    >
      <Select
        aria-label={t("phone.devices.accessLabel", { name: device.name })}
        value={device.access}
        disabled={busy}
        options={[
          { value: "full", label: t("phone.devices.full") },
          { value: "cards", label: t("phone.devices.cards") },
        ]}
        onValueChange={(value) =>
          void run(() => phoneApi.setAccess(device.id, value as PhoneAccess)).then(() =>
            setBusy(false),
          )
        }
      />
      <Button
        variant="secondary"
        busy={busy}
        aria-label={t("phone.devices.revokeLabel", { name: device.name })}
        data-testid="phone-revoke"
        onClick={() => void run(() => phoneApi.revoke(device.id))}
      >
        {t("phone.devices.revoke")}
      </Button>
    </SettingsRow>
  );
}

function DevicesCard(props: { status: PhoneStatus; onStatus: (s: PhoneStatus) => void }) {
  const { devices } = props.status;
  return (
    <SettingsGroupCard title={t("phone.devices.title")} help={t("phone.devices.help")}>
      {devices.length === 0 ? (
        <SettingsRow plain title={t("phone.devices.none")} />
      ) : (
        <div data-testid="phone-devices" className="flex flex-col">
          {devices.map((d) => (
            <DeviceRow key={d.id} device={d} onStatus={props.onStatus} />
          ))}
        </div>
      )}
    </SettingsGroupCard>
  );
}

export function PhonePane() {
  const { status, setStatus, error, refresh } = usePhoneStatus();
  const [busy, setBusy] = useState(false);
  const [saveError, setSaveError] = useState<string | null>(null);
  if (!status) {
    return error ? (
      <p role="alert" className="text-small text-danger">
        {t("phone.access.saveFailed", { reason: error })}
      </p>
    ) : null;
  }
  const toggle = async (on: boolean) => {
    setBusy(true);
    setSaveError(null);
    try {
      setStatus(await phoneApi.setEnabled(on));
    } catch (e) {
      setSaveError(reason(e));
      void refresh();
    } finally {
      setBusy(false);
    }
  };
  return (
    <div className="flex flex-col gap-6" data-testid="phone-pane">
      <AccessCard
        status={status}
        busy={busy}
        onToggle={(on) => void toggle(on)}
        onStatus={setStatus}
        error={saveError}
      />
      {status.enabled && status.state === "on" ? (
        <PairCard status={status} onStatus={setStatus} />
      ) : null}
      <DevicesCard status={status} onStatus={setStatus} />
    </div>
  );
}
