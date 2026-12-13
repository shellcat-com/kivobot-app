import type { AppInfo, ClientFileStatus, RpcResult } from "@kivobot/contracts";
import { Button, cn, Input } from "@kivobot/ui";
import { useEffect, useId, useState } from "react";
import { t } from "../../copy/en";
import { errorText } from "./data/source";
import { CopyButton } from "./RegistryView";
import { loadClientFile, saveClientFileUrl, saveClientId } from "./useApps";

// Sign-in registration (M2, T45), for an app whose sign-in accepts only apps it knows: a
// client id the user registered on the app's site, or KivoBot's public client file (an
// OAuth Client ID Metadata Document). The MCP authorization spec's order is the order here:
// the client id first, then the file. The daemon checks the file's address the way a
// sign-in server would, and says when it cannot be read from outside this Mac.

/** The loopback address KivoBot's sign-in comes back to. Any port. */
const REDIRECT = "http://127.0.0.1/callback";

type FileInfo = RpcResult<"apps.clientFile">;

export function ClientSetup(props: { app: AppInfo; readOnly: boolean }) {
  const { app } = props;
  const headingId = useId();
  return (
    <section
      aria-labelledby={headingId}
      className="flex flex-col gap-3 rounded-card border border-border p-3"
      data-testid="client-setup"
    >
      <div className="flex flex-col gap-1">
        <h4 id={headingId} className="text-body font-semibold">
          {t("appsDepth.client.title")}
        </h4>
        <p className="text-small text-muted">{t("appsDepth.client.intro", { name: app.name })}</p>
      </div>
      <ClientIdForm app={app} readOnly={props.readOnly} />
      <ClientFile app={app} readOnly={props.readOnly} />
    </section>
  );
}

function ClientIdForm(props: { app: AppInfo; readOnly: boolean }) {
  const { app } = props;
  const id = useId();
  const hintId = useId();
  const [value, setValue] = useState(app.clientId ?? "");
  const [missing, setMissing] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  async function save(next: string | null) {
    setBusy(true);
    setError(null);
    try {
      const saved = await saveClientId(app, next);
      setValue(saved.clientId ?? "");
    } catch (e) {
      setError(t("appsDepth.client.idFailed", { reason: errorText(e) }));
    } finally {
      setBusy(false);
    }
  }

  return (
    <form
      className="flex flex-col gap-2"
      onSubmit={(e) => {
        e.preventDefault();
        if (!value.trim()) {
          setMissing(true);
          return;
        }
        void save(value.trim());
      }}
      data-testid="client-id-form"
    >
      <p className="text-small font-medium">{t("appsDepth.client.idTitle")}</p>
      <p id={hintId} className="text-small text-muted">
        {t("appsDepth.client.idHint", { name: app.name, redirect: REDIRECT })}
      </p>
      <label htmlFor={id} className="sr-only">
        {t("appsDepth.client.idLabel")}
      </label>
      <Input
        id={id}
        value={value}
        spellCheck={false}
        autoComplete="off"
        maxLength={500}
        placeholder={t("appsDepth.client.idLabel")}
        invalid={missing}
        aria-describedby={hintId}
        className="font-code"
        onChange={(e) => {
          setValue(e.target.value);
          setMissing(false);
        }}
        data-testid="client-id"
      />
      {missing ? (
        <p className="text-small text-danger">{t("appsDepth.client.idRequired")}</p>
      ) : null}
      {app.clientId ? (
        <p role="status" className="text-small text-muted" data-testid="client-id-saved">
          {t("appsDepth.client.idSaved", { name: app.name })}
        </p>
      ) : null}
      {error ? (
        <p role="alert" className="text-small text-danger">
          {error}
        </p>
      ) : null}
      <div className="flex flex-wrap gap-2">
        <Button
          type="submit"
          variant="secondary"
          busy={busy}
          disabled={props.readOnly}
          {...(props.readOnly ? { disabledReason: t("apps.readOnly") } : {})}
          data-testid="client-id-save"
        >
          {t("appsDepth.client.idSave")}
        </Button>
        {app.clientId ? (
          <Button
            variant="text"
            disabled={props.readOnly || busy}
            onClick={() => void save(null)}
            data-testid="client-id-remove"
          >
            {t("appsDepth.client.idRemove")}
          </Button>
        ) : null}
      </div>
    </form>
  );
}

const STATUS_TONE: Record<ClientFileStatus, string> = {
  ok: "text-success",
  local: "text-warning",
  unreachable: "text-warning",
  mismatch: "text-danger",
  not_set: "text-muted",
};

function ClientFile(props: { app: AppInfo; readOnly: boolean }) {
  const { app } = props;
  const id = useId();
  const hintId = useId();
  const [info, setInfo] = useState<FileInfo | null>(null);
  const [value, setValue] = useState("");
  const [checking, setChecking] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [invalid, setInvalid] = useState(false);
  const [busy, setBusy] = useState(false);

  async function check() {
    setChecking(true);
    setError(null);
    try {
      const next = await loadClientFile();
      setInfo(next);
      setValue(next.url ?? "");
    } catch (e) {
      setError(t("appsDepth.client.fileLoadFailed", { reason: errorText(e) }));
    } finally {
      setChecking(false);
    }
  }

  // biome-ignore lint/correctness/useExhaustiveDependencies: one check when the section opens.
  useEffect(() => {
    void check();
  }, []);

  async function save(url: string | null) {
    if (url !== null && !validFileUrl(url)) {
      setInvalid(true);
      return;
    }
    setBusy(true);
    setError(null);
    try {
      await saveClientFileUrl(url);
      await check();
    } catch (e) {
      setError(t("appsDepth.client.fileFailed", { reason: errorText(e) }));
    } finally {
      setBusy(false);
    }
  }

  const status = info?.status ?? null;
  return (
    <form
      className="flex flex-col gap-2 border-border border-t pt-3"
      onSubmit={(e) => {
        e.preventDefault();
        void save(value.trim() || null);
      }}
      data-testid="client-file-form"
    >
      <div className="flex flex-wrap items-baseline justify-between gap-2">
        <p className="text-small font-medium">{t("appsDepth.client.fileTitle")}</p>
        {status ? (
          <p
            className={cn("text-caption font-medium", STATUS_TONE[status])}
            data-testid="client-file-status"
            data-status={status}
          >
            {t(`appsDepth.client.status.${status}`)}
          </p>
        ) : null}
      </div>
      <p id={hintId} className="text-small text-muted">
        {t("appsDepth.client.fileHint", { name: app.name })} {t("appsDepth.client.fileServes")}
      </p>
      <label htmlFor={id} className="text-small">
        {t("appsDepth.client.fileLabel")}
      </label>
      <Input
        id={id}
        type="url"
        inputMode="url"
        value={value}
        spellCheck={false}
        placeholder={t("appsDepth.client.filePlaceholder")}
        invalid={invalid}
        aria-describedby={hintId}
        className="font-code"
        onChange={(e) => {
          setValue(e.target.value);
          setInvalid(false);
        }}
        data-testid="client-file-url"
      />
      {invalid ? (
        <p className="text-small text-danger">{t("appsDepth.client.fileInvalid")}</p>
      ) : null}
      <div role="status" aria-live="polite" className="flex flex-col gap-1 text-small">
        {checking ? (
          <p className="text-muted">{t("appsDepth.client.fileChecking")}</p>
        ) : info && info.status !== "not_set" ? (
          <>
            <p data-testid="client-file-message">{info.message}</p>
            {info.status !== "ok" ? (
              <p className="text-muted">{t("appsDepth.client.fileFallback")}</p>
            ) : null}
          </>
        ) : null}
      </div>
      {error ? (
        <p role="alert" className="text-small text-danger">
          {error}
        </p>
      ) : null}
      <div className="flex flex-wrap gap-2">
        <Button
          type="submit"
          variant="secondary"
          busy={busy}
          disabled={props.readOnly}
          {...(props.readOnly ? { disabledReason: t("apps.readOnly") } : {})}
          data-testid="client-file-save"
        >
          {t("appsDepth.client.fileSave")}
        </Button>
        {info?.url ? (
          <>
            <Button
              variant="text"
              disabled={checking || props.readOnly}
              onClick={() => void check()}
              data-testid="client-file-check"
            >
              {t("appsDepth.client.fileCheck")}
            </Button>
            <Button
              variant="text"
              disabled={busy || props.readOnly}
              onClick={() => void save(null)}
            >
              {t("appsDepth.client.fileClear")}
            </Button>
          </>
        ) : null}
        {info?.document ? (
          <CopyButton
            text={info.document}
            label={t("appsDepth.client.fileCopy")}
            testId="client-file-copy"
          >
            {t("appsDepth.client.fileCopy")}
          </CopyButton>
        ) : null}
      </div>
    </form>
  );
}

/** An HTTPS address with a path to the file. The daemon checks the rest. */
export function validFileUrl(value: string): boolean {
  try {
    const url = new URL(value.trim());
    return url.protocol === "https:" && url.pathname !== "/" && !url.username && !url.hash;
  } catch {
    return false;
  }
}
