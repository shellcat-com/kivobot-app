import type { RpcResult } from "@kivobot/contracts";
import { Button, cn, Input, Skeleton } from "@kivobot/ui";
import { CircleAlert, CircleCheck, ExternalLink, WifiOff } from "lucide-react";
import { type FormEvent, useCallback, useEffect, useState } from "react";
import { call } from "../../client/rpc";
import { t } from "../../copy/en";
import { useConnectionStatus } from "../../hooks";
import { SettingsGroupCard, SettingsRow } from "./SettingsRow";

// Settings → Web search (T52b, ADR 0025): the search service, the user's free Tavily key,
// a test search, and this month's count. The key goes to the daemon once and never comes
// back: the pane only learns whether one is saved.

export const SIGN_UP_URL = "https://app.tavily.com";

export const WEB_SEARCH_ROWS = [
  t("botTools.webSearch.service"),
  t("botTools.webSearch.addKey"),
  t("botTools.webSearch.key"),
  t("botTools.webSearch.test"),
  t("botTools.webSearch.used"),
];

type Status = RpcResult<"webSearch.status">;
type TestResult = RpcResult<"webSearch.test">;

const message = (e: unknown) => (e instanceof Error ? e.message : String(e));
const number = (n: number) => n.toLocaleString("en-US");

export interface WebSearchViewProps {
  /** null while loading. */
  status: Status | null;
  loadError: string | null;
  offline: boolean;
  draft: string;
  saving: boolean;
  saveError: string | null;
  removing: boolean;
  testing: boolean;
  test: TestResult | null;
  onDraft(value: string): void;
  onSave(): void;
  onRemove(): void;
  onTest(): void;
  onRetry(): void;
}

function TestLine(props: { test: TestResult | null }) {
  const { test } = props;
  if (!test) return null;
  const Icon = test.ok ? CircleCheck : CircleAlert;
  return (
    <p
      role={test.ok ? "status" : "alert"}
      className={cn(
        "flex items-start gap-1.5 text-small",
        test.ok ? "text-success" : "text-danger",
      )}
      data-testid="web-search-test-result"
    >
      <Icon className="mt-0.5 size-4 shrink-0" strokeWidth={1.5} aria-hidden="true" />
      <span className="min-w-0">{test.message}</span>
    </p>
  );
}

function SignUpLink() {
  return (
    <a
      href={SIGN_UP_URL}
      target="_blank"
      rel="noreferrer noopener"
      className="inline-flex items-center gap-1 rounded-control text-fg underline decoration-border-control underline-offset-2 hover:decoration-current"
      data-testid="web-search-sign-up"
    >
      {t("botTools.webSearch.signUp")}
      <ExternalLink className="size-3.5" strokeWidth={1.5} aria-hidden="true" />
    </a>
  );
}

/** The pane's look for each state. No calls here, so every state renders in a test. */
export function WebSearchView(props: WebSearchViewProps) {
  const { status } = props;
  const limitReached =
    status?.keySaved === true &&
    status.monthlyLimit !== null &&
    status.usedThisMonth >= status.monthlyLimit;

  return (
    <div className="flex flex-col gap-8" data-testid="web-search-pane">
      {props.offline ? (
        <p
          role="status"
          className="flex items-center gap-2 px-1 text-small text-warning"
          data-testid="web-search-offline"
        >
          <WifiOff className="size-4 shrink-0" strokeWidth={1.5} aria-hidden="true" />
          {t("botTools.webSearch.offline")}
        </p>
      ) : null}
      <SettingsGroupCard title={t("botTools.webSearch.title")} help={t("botTools.webSearch.help")}>
        <SettingsRow
          plain
          title={t("botTools.webSearch.service")}
          help={t("botTools.webSearch.freeTier")}
        >
          {status ? (
            <span className="text-body text-muted" data-testid="web-search-provider">
              {status.keySaved
                ? t("botTools.webSearch.serviceTavily")
                : t("botTools.webSearch.serviceBasic")}
            </span>
          ) : props.loadError ? null : (
            <Skeleton className="h-4 w-32" />
          )}
        </SettingsRow>

        {props.loadError ? (
          <SettingsRow
            plain
            title={t("botTools.webSearch.key")}
            below={
              <div role="alert" className="flex items-center gap-2 text-small text-danger">
                <span className="min-w-0 flex-1">
                  {t("botTools.webSearch.loadFailed", { reason: props.loadError })}
                </span>
                <Button variant="text" onClick={props.onRetry}>
                  {t("botTools.webSearch.retry")}
                </Button>
              </div>
            }
          />
        ) : status && !status.keySaved ? (
          <SettingsRow
            title={t("botTools.webSearch.addKey")}
            help={
              <>
                {t("botTools.webSearch.addKeyHelp")} <SignUpLink />
              </>
            }
            below={
              props.saveError ? (
                <p
                  role="alert"
                  className="text-small text-danger"
                  data-testid="web-search-save-error"
                >
                  {props.saveError}
                </p>
              ) : null
            }
          >
            {({ controlId, helpId }) => (
              <form
                className="flex flex-wrap items-center gap-2"
                onSubmit={(e: FormEvent) => {
                  e.preventDefault();
                  props.onSave();
                }}
              >
                <Input
                  id={controlId}
                  type="password"
                  autoComplete="off"
                  spellCheck={false}
                  placeholder={t("botTools.webSearch.keyPlaceholder")}
                  value={props.draft}
                  aria-describedby={helpId}
                  invalid={props.saveError !== null}
                  onChange={(e) => props.onDraft(e.target.value)}
                  className="w-56 font-code"
                  data-testid="web-search-key"
                />
                <Button
                  type="submit"
                  variant="primary"
                  busy={props.saving}
                  data-testid="web-search-save"
                >
                  {t("botTools.webSearch.save")}
                </Button>
              </form>
            )}
          </SettingsRow>
        ) : status ? (
          <>
            <SettingsRow
              plain
              title={t("botTools.webSearch.key")}
              help={t("botTools.webSearch.keyHelp")}
              below={
                <>
                  <TestLine test={props.test} />
                  {props.saveError ? (
                    <p role="alert" className="text-small text-danger">
                      {props.saveError}
                    </p>
                  ) : null}
                </>
              }
            >
              <Button
                onClick={props.onTest}
                busy={props.testing}
                disabled={props.offline}
                disabledReason={t("botTools.webSearch.testOffline")}
                data-testid="web-search-test"
              >
                {t("botTools.webSearch.test")}
              </Button>
              <Button
                variant="text"
                onClick={props.onRemove}
                busy={props.removing}
                data-testid="web-search-remove"
              >
                {t("botTools.webSearch.remove")}
              </Button>
            </SettingsRow>
            <SettingsRow
              plain
              title={t("botTools.webSearch.used")}
              help={limitReached ? t("botTools.webSearch.limitReached") : undefined}
            >
              <span
                className={cn(
                  "text-body tabular-nums",
                  limitReached ? "text-warning" : "text-muted",
                )}
                data-testid="web-search-used"
              >
                {limitReached ? (
                  <CircleAlert
                    className="mr-1 inline size-4 align-[-3px]"
                    strokeWidth={1.5}
                    aria-hidden="true"
                  />
                ) : null}
                {t("botTools.webSearch.usedValue", {
                  used: number(status.usedThisMonth),
                  limit: number(status.monthlyLimit ?? 0),
                })}
              </span>
            </SettingsRow>
          </>
        ) : (
          <SettingsRow
            plain
            title={t("botTools.webSearch.key")}
            help={<Skeleton className="h-4 w-48" />}
          />
        )}
      </SettingsGroupCard>
    </div>
  );
}

function useOnline(): boolean {
  const [online, setOnline] = useState(() =>
    typeof navigator === "undefined" ? true : navigator.onLine !== false,
  );
  useEffect(() => {
    const up = () => setOnline(true);
    const down = () => setOnline(false);
    window.addEventListener("online", up);
    window.addEventListener("offline", down);
    return () => {
      window.removeEventListener("online", up);
      window.removeEventListener("offline", down);
    };
  }, []);
  return online;
}

export function WebSearchPane() {
  const { connection } = useConnectionStatus();
  const online = useOnline();
  const [status, setStatus] = useState<Status | null>(null);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [draft, setDraft] = useState("");
  const [saving, setSaving] = useState(false);
  const [saveError, setSaveError] = useState<string | null>(null);
  const [removing, setRemoving] = useState(false);
  const [testing, setTesting] = useState(false);
  const [test, setTest] = useState<TestResult | null>(null);

  const load = useCallback(() => {
    setLoadError(null);
    call("webSearch.status", {}).then(setStatus, (e: unknown) => setLoadError(message(e)));
  }, []);
  useEffect(() => {
    if (connection === "open") load();
  }, [connection, load]);

  const save = () => {
    const key = draft.trim();
    if (key === "") {
      setSaveError(t("botTools.webSearch.emptyKey"));
      return;
    }
    setSaving(true);
    setSaveError(null);
    call("webSearch.setKey", { key })
      .then(() => {
        // The field is cleared at once: the key is never kept in the page.
        setDraft("");
        setTest(null);
        load();
      })
      .catch((e: unknown) => setSaveError(message(e)))
      .finally(() => setSaving(false));
  };

  const remove = () => {
    setRemoving(true);
    setSaveError(null);
    call("webSearch.setKey", { key: null })
      .then(() => {
        setTest(null);
        load();
      })
      .catch((e: unknown) =>
        setSaveError(t("botTools.webSearch.removeFailed", { reason: message(e) })),
      )
      .finally(() => setRemoving(false));
  };

  const runTest = () => {
    if (!online || testing) return;
    setTesting(true);
    setTest(null);
    call("webSearch.test", {}, { timeoutMs: 20_000 })
      .then((result) => {
        setTest(result);
        load();
      })
      .catch((e: unknown) =>
        setTest({ ok: false, message: t("botTools.webSearch.testFailed", { reason: message(e) }) }),
      )
      .finally(() => setTesting(false));
  };

  return (
    <WebSearchView
      status={status}
      loadError={loadError}
      offline={!online}
      draft={draft}
      saving={saving}
      saveError={saveError}
      removing={removing}
      testing={testing}
      test={test}
      onDraft={(value) => {
        setDraft(value);
        if (saveError) setSaveError(null);
      }}
      onSave={save}
      onRemove={remove}
      onTest={runTest}
      onRetry={load}
    />
  );
}
