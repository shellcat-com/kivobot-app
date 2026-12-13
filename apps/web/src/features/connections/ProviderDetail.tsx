import type { Connection } from "@kivobot/contracts";
import { Button, Input, StatusDot } from "@kivobot/ui";
import { ExternalLink, LogIn } from "lucide-react";
import { useEffect, useId, useState } from "react";
import { t } from "../../copy/en";
import { useConnectionStatus } from "../../hooks";
import { shell } from "../shell/store";
import { useUpdateConnection } from "./actions";
import { BillingLabel } from "./BillingLabel";
import { InstallSteps } from "./InstallSteps";
import { installInfo, NO_MCP_ISOLATION } from "./install";
import { ProviderLaunchSettings, ProviderVersion } from "./ProviderLaunch";
import { ProviderModels } from "./ProviderModels";
import { ProviderIcon } from "./ProviderRow";
import { connectionErrorText, isUntested, providerName, statusLine, statusTone } from "./status";

function needsSignIn(c: Connection): boolean {
  return c.state === "needs_sign_in" || (c.state === "error" && c.error === "needs_sign_in");
}

function Field(props: {
  title: string;
  help: string;
  value: string;
  placeholder: string;
  code?: boolean;
  disabled?: boolean;
  onCommit: (value: string) => void;
}) {
  const id = useId();
  const [draft, setDraft] = useState(props.value);
  useEffect(() => setDraft(props.value), [props.value]);
  const commit = () => {
    if (draft.trim() !== props.value) props.onCommit(draft.trim());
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
        className={props.code ? "w-64! font-code text-code" : "w-64!"}
      />
    </div>
  );
}

/** The right side of the Providers card for the selected provider. */
export function ProviderDetail(props: {
  connection: Connection;
  onRefresh: () => void;
  refreshing: boolean;
}) {
  const c = props.connection;
  const name = providerName(c);
  const { connection } = useConnectionStatus();
  const { update, error } = useUpdateConnection();
  const offline = connection !== "open";
  const errorText = c.state === "error" ? connectionErrorText(c) : null;
  const ready = c.state === "connected" || c.state === "untested_version";
  const docsUrl = installInfo(c).docsUrl;
  const noIsolation = c.kind === "acp" && NO_MCP_ISOLATION.includes(c.preset ?? "");

  return (
    <div className="flex min-w-0 flex-col gap-5 p-5" data-testid="provider-detail">
      <div className="flex items-center gap-3">
        <ProviderIcon />
        <h3 className="min-w-0 flex-1 truncate text-section font-semibold">{name}</h3>
        {c.version ? <span className="font-code text-code text-faint">v{c.version}</span> : null}
      </div>

      <section className="flex flex-col gap-2" aria-label={t("connections.detail.status")}>
        <h4 className="text-body font-semibold">{t("connections.detail.status")}</h4>
        <StatusDot tone={statusTone(c)} label={statusLine(c)} className="text-body" />
        {c.state === "connected" || c.state === "untested_version" ? (
          <BillingLabel billing={c.billing} provider={name} />
        ) : null}
        {c.state === "untested_version" ? (
          <p className="text-small text-muted">
            {t("connections.detail.untestedVersion", { provider: name })}
          </p>
        ) : null}
        {isUntested(c) ? (
          <p className="text-small text-muted">
            {t("connections.detail.untestedPreset", { provider: name })}
          </p>
        ) : null}
        {noIsolation ? (
          <p className="text-small text-muted" data-testid="no-mcp-isolation">
            {c.preset === "custom"
              ? t("providerSetup.custom.untested")
              : t("providerSetup.isolation.none", { provider: name })}
          </p>
        ) : null}
        {docsUrl ? (
          <a
            href={docsUrl}
            target="_blank"
            rel="noreferrer noopener"
            className="inline-flex w-fit items-center gap-1 rounded-control text-small text-muted underline-offset-2 hover:text-fg hover:underline"
          >
            {t("providerSetup.docs", { provider: name })}
            <ExternalLink className="size-3.5" strokeWidth={1.5} aria-hidden="true" />
          </a>
        ) : null}
        {errorText && c.error !== "needs_sign_in" ? (
          <p className="text-small text-muted">{t("connections.detail.errorNext")}</p>
        ) : null}
        {!c.enabled ? (
          <p className="text-small text-muted">{t("connections.detail.off", { provider: name })}</p>
        ) : null}
        {needsSignIn(c) ? (
          <div className="flex flex-col items-start gap-2 pt-1">
            <p className="text-small text-muted">
              {t("connections.detail.signInHelp", { provider: name })}
            </p>
            <Button
              variant="primary"
              icon={<LogIn className="size-4" strokeWidth={1.5} aria-hidden="true" />}
              disabled={offline}
              disabledReason={t("connections.needsDaemon")}
              onClick={() => shell().openSignIn(c.id)}
              data-testid="open-sign-in"
            >
              {t("connections.detail.openSignIn")}
            </Button>
          </div>
        ) : null}
        {c.state === "error" ? (
          <div>
            <Button variant="secondary" busy={props.refreshing} onClick={props.onRefresh}>
              {t("connections.refresh")}
            </Button>
          </div>
        ) : null}
        {c.state === "not_installed" ? (
          <InstallSteps connection={c} onRefresh={props.onRefresh} refreshing={props.refreshing} />
        ) : null}
      </section>

      <ProviderVersion connection={c} />

      <section className="flex flex-col divide-y divide-border border-y border-border">
        <Field
          title={t("connections.detail.displayName")}
          help={t("connections.detail.displayNameHelp")}
          value={c.displayName ?? ""}
          placeholder={c.label}
          disabled={offline}
          onCommit={(v) => void update({ id: c.id, displayName: v === "" ? null : v })}
        />
        <Field
          title={t("connections.detail.binaryPath")}
          help={t("connections.detail.binaryPathHelp", { provider: c.label })}
          value={c.binaryPathOverride ?? ""}
          placeholder={c.binaryPath ?? t("connections.detail.binaryPathNone")}
          code
          disabled={offline}
          onCommit={(v) => void update({ id: c.id, binaryPathOverride: v === "" ? null : v })}
        />
      </section>
      {error ? (
        <p role="alert" className="text-small text-danger">
          {t("connections.couldNotSave", { reason: error })}
        </p>
      ) : null}

      <ProviderLaunchSettings
        connection={c}
        disabled={offline}
        onUpdate={(patch) => update({ id: c.id, ...patch })}
      />

      <section className="flex flex-col gap-2" aria-label={t("connections.models.title")}>
        <h4 className="text-body font-semibold">{t("connections.models.title")}</h4>
        {ready ? (
          <ProviderModels connection={c} />
        ) : (
          <p className="text-small text-muted">
            {t("connections.models.notReady", { provider: name })}
          </p>
        )}
      </section>
    </div>
  );
}
