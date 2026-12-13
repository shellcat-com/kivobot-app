import { Button, Dialog, StatusDot } from "@kivobot/ui";
import { FitAddon } from "@xterm/addon-fit";
import { Terminal } from "@xterm/xterm";
import "@xterm/xterm/css/xterm.css";
import type { Connection } from "@kivobot/contracts";
import { useCallback, useEffect, useRef, useState } from "react";
import { onLive } from "../../client/live";
import { call } from "../../client/rpc";
import { t } from "../../copy/en";
import { isReady, useAppStore, useConnectionStatus, useConnections } from "../../hooks";
import { shell, useShell } from "../shell/store";
import { loadModels } from "./models";
import { notReadyReason, providerName } from "./status";

export type SignInPhase =
  | { kind: "starting" }
  | { kind: "running" }
  /** The command ended well. The provider is being checked again. */
  | { kind: "checking" }
  | { kind: "signedIn" }
  /** The command ended well, but the provider still cannot be used. `state` says why. */
  | { kind: "notReady"; state: string }
  | { kind: "exited"; code: number }
  | { kind: "failed"; reason: string };

/** How long "Signed in" shows before the dialog closes by itself. */
export const SIGNED_IN_CLOSE_MS = 1200;

function token(name: string): string {
  return getComputedStyle(document.documentElement).getPropertyValue(name).trim();
}

/** What the dialog says for each phase. Pure, for tests. */
export function phaseText(phase: SignInPhase, provider: string): string {
  switch (phase.kind) {
    case "starting":
      return t("connections.signIn.starting", { provider });
    case "running":
      return t("connections.signIn.running", { provider });
    case "checking":
      return t("connections.signIn.checking", { provider });
    case "signedIn":
      return t("connections.signIn.signedIn", { provider });
    case "notReady":
      return t("connections.signIn.notReady", { provider, state: phase.state });
    case "exited":
      return t("connections.signIn.exited", { code: phase.code });
    case "failed":
      return t("connections.signIn.failed", { reason: phase.reason });
  }
}

/**
 * The phase after the sign-in command ended with code 0 and the provider was checked
 * again. Success only when the provider is ready; a command can end well without signing in.
 */
export function phaseAfterCheck(connection: Connection | undefined): SignInPhase {
  if (connection && isReady(connection)) return { kind: "signedIn" };
  const state = connection ? notReadyReason(connection) : null;
  return { kind: "notReady", state: state ?? t("connections.state.error") };
}

/** True while the provider's command runs, so closing would stop a sign-in half way. */
export function isRunning(phase: SignInPhase): boolean {
  return phase.kind === "starting" || phase.kind === "running";
}

/** What the close button does: ask once while the sign-in runs, else close. */
export function closeStep(phase: SignInPhase, asked: boolean): "ask" | "close" {
  return isRunning(phase) && !asked ? "ask" : "close";
}

/**
 * Open sign-in: a terminal that runs the provider's own sign-in command (master plan 4.11).
 * Bytes pass between the terminal and the daemon untouched. When the command ends well the
 * provider is checked again, and the dialog closes by itself only if it is ready.
 */
export function SignInTerminalDialog() {
  const connectionId = useShell((s) => s.signInConnectionId);
  const { byId } = useConnections();
  const connection = connectionId ? byId[connectionId] : undefined;
  if (!connectionId || !connection) return null;
  return (
    <SignInSession
      key={connectionId}
      connectionId={connectionId}
      provider={providerName(connection)}
    />
  );
}

function SignInSession(props: { connectionId: string; provider: string }) {
  // The dialog renders its content in a portal after this component mounts, so the
  // terminal waits for its host element through a callback ref.
  const [host, setHost] = useState<HTMLDivElement | null>(null);
  const [ready, setReady] = useState(false);
  const termRef = useRef<{ term: Terminal; fit: FitAddon } | null>(null);
  const idRef = useRef<string | null>(null);
  const [phase, setPhase] = useState<SignInPhase>({ kind: "starting" });
  const [attempt, setAttempt] = useState(0);
  const [asking, setAsking] = useState(false);
  const { connection } = useConnectionStatus();

  const close = useCallback(() => {
    const id = idRef.current;
    idRef.current = null;
    if (id) void call("terminal.close", { terminalId: id }).catch(() => {});
    shell().closeSignIn();
  }, []);

  // The daemon went away: the terminal is gone with it (master plan 5.2).
  useEffect(() => {
    if (connection === "offline" || connection === "signed_out") {
      shell().notify(t("connections.signIn.lost", { provider: props.provider }));
      close();
    }
  }, [connection, close, props.provider]);

  useEffect(() => {
    const el = host;
    if (!el) return;
    const term = new Terminal({
      convertEol: false,
      cursorBlink: true,
      fontFamily: token("--font-code") || "monospace",
      fontSize: Number.parseFloat(token("--size-code")) || 13,
      theme: {
        background: token("--surface-2"),
        foreground: token("--text"),
        cursor: token("--accent"),
        selectionBackground: token("--surface-3"),
      },
    });
    const fit = new FitAddon();
    term.loadAddon(fit);
    term.open(el);
    fit.fit();
    termRef.current = { term, fit };
    const input = term.onData((data) => {
      const id = idRef.current;
      if (id) void call("terminal.input", { terminalId: id, data }).catch(() => {});
    });
    const observer = new ResizeObserver(() => {
      fit.fit();
      const id = idRef.current;
      if (id)
        void call("terminal.resize", { terminalId: id, cols: term.cols, rows: term.rows }).catch(
          () => {},
        );
    });
    observer.observe(el);
    term.focus();
    setReady(true);
    return () => {
      observer.disconnect();
      input.dispose();
      term.dispose();
      termRef.current = null;
      setReady(false);
    };
  }, [host]);

  // `attempt` starts the sign-in again after Try again.
  // biome-ignore lint/correctness/useExhaustiveDependencies: attempt is the retry trigger.
  useEffect(() => {
    if (!ready) return;
    let cancelled = false;
    let timer: ReturnType<typeof setTimeout> | null = null;
    // Bytes can arrive before `connections.signIn` answers. Keep them until the id is known.
    const early = new Map<string, string>();
    const off = onLive((event) => {
      if (event.type === "terminal.data") {
        if (event.terminalId === idRef.current) termRef.current?.term.write(event.data);
        else if (idRef.current === null)
          early.set(event.terminalId, (early.get(event.terminalId) ?? "") + event.data);
      }
      if (event.type === "terminal.exit" && event.terminalId === idRef.current) {
        idRef.current = null;
        if (event.code === 0) {
          setPhase({ kind: "checking" });
          void call("connections.refresh", {})
            .catch(() => call("connections.list", {}))
            .catch(() => null)
            .then((answer) => {
              if (cancelled) return;
              const checked =
                answer?.connections.find((c) => c.id === props.connectionId) ??
                useAppStore.getState().connections[props.connectionId];
              const next = phaseAfterCheck(checked);
              setPhase(next);
              if (next.kind !== "signedIn") return;
              void loadModels(props.connectionId, true);
              timer = setTimeout(() => shell().closeSignIn(), SIGNED_IN_CLOSE_MS);
            });
        } else {
          setPhase({ kind: "exited", code: event.code });
        }
      }
    });
    setPhase({ kind: "starting" });
    termRef.current?.term.reset();
    call("connections.signIn", { connectionId: props.connectionId })
      .then(({ terminalId }) => {
        if (cancelled) {
          void call("terminal.close", { terminalId }).catch(() => {});
          return;
        }
        idRef.current = terminalId;
        const before = early.get(terminalId);
        if (before) termRef.current?.term.write(before);
        early.clear();
        setPhase({ kind: "running" });
        const tr = termRef.current;
        if (tr)
          void call("terminal.resize", {
            terminalId,
            cols: tr.term.cols,
            rows: tr.term.rows,
          }).catch(() => {});
      })
      .catch((e: unknown) => {
        if (!cancelled)
          setPhase({ kind: "failed", reason: e instanceof Error ? e.message : String(e) });
      });
    return () => {
      cancelled = true;
      off();
      if (timer) clearTimeout(timer);
      // Unmounted or restarted with the command still running (the provider was removed,
      // say): close the daemon's terminal so it is not left behind.
      const id = idRef.current;
      idRef.current = null;
      if (id) void call("terminal.close", { terminalId: id }).catch(() => {});
    };
  }, [props.connectionId, attempt, ready]);

  const tone =
    phase.kind === "signedIn"
      ? "success"
      : phase.kind === "exited" || phase.kind === "failed" || phase.kind === "notReady"
        ? "danger"
        : "neutral";
  const canRetry = phase.kind === "exited" || phase.kind === "failed" || phase.kind === "notReady";
  const running = isRunning(phase);
  // The question only stands while the sign-in runs.
  const showQuestion = asking && running;

  return (
    <Dialog
      open
      // Esc and a click outside must not stop a sign-in half way. The close button asks once.
      dismissible={!running}
      onOpenChange={(next) => {
        if (next) return;
        if (closeStep(phase, showQuestion) === "ask") setAsking(true);
        else close();
      }}
      title={t("connections.signIn.title", { provider: props.provider })}
      description={t("connections.signIn.description", { provider: props.provider })}
      closeLabel={t("connections.close")}
      className="w-[min(calc(var(--space-12)*15),calc(100vw-var(--space-8)))]!"
      footer={
        showQuestion ? (
          <div
            role="alert"
            data-testid="sign-in-stop-question"
            className="flex flex-1 flex-wrap items-center justify-end gap-2"
          >
            <span className="mr-auto text-body">{t("connections.signIn.stopQuestion")}</span>
            <Button variant="secondary" autoFocus onClick={() => setAsking(false)}>
              {t("connections.signIn.keepGoing")}
            </Button>
            <Button variant="danger" onClick={close}>
              {t("connections.signIn.stop")}
            </Button>
          </div>
        ) : (
          <>
            {canRetry ? (
              <Button
                variant="primary"
                onClick={() => {
                  setAsking(false);
                  setAttempt((n) => n + 1);
                }}
              >
                {t("connections.retry")}
              </Button>
            ) : null}
            <Button variant="secondary" onClick={close}>
              {phase.kind === "signedIn"
                ? t("connections.signIn.done")
                : t("connections.signIn.cancel")}
            </Button>
          </>
        )
      }
    >
      <div className="flex flex-col gap-3">
        <div role="status" aria-live="polite" data-testid="sign-in-status">
          <StatusDot tone={tone} label={phaseText(phase, props.provider)} className="text-body" />
        </div>
        <div
          ref={setHost}
          data-testid="sign-in-terminal"
          className="h-72 overflow-hidden rounded-card bg-surface-2 p-2"
        />
        <p className="text-small text-muted">{t("connections.signIn.privacy")}</p>
      </div>
    </Dialog>
  );
}
