import type { PageKind } from "@kivobot/contracts";
import { Button, cn, Skeleton } from "@kivobot/ui";
import { ShieldAlert } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { t } from "../../copy/en";
import { useConnectionStatus } from "../../hooks";
import { frameUrl } from "./api";
import { frameLoads } from "./logic";

// The locked frame for HTML and PDF pages (M2, T50, ADR 0023). The page comes from the pages
// origin, a separate local origin, with no network and no way into KivoBot. An HTML page runs
// in `sandbox="allow-scripts"`: no same-origin access, no top navigation, no popups, no forms,
// no dialogs.
//
// The app's own document carries `frame-src 'self' <pages origin>`, so the browser refuses to
// load any other address in the frame, and no request leaves. The app hears of that refusal
// (a `securitypolicyviolation` event), and a second `load` also means the page went to
// another address: either way the frame goes, and the reader says so with Load again.
//
// The policy names the pages port of the daemon that served this window. After a restart on
// another port the browser refuses the new pages origin too; the reader then asks for a reload.

type State =
  | { kind: "loading" }
  | { kind: "ready"; url: string }
  | { kind: "failed"; reason: string }
  | { kind: "navigated" }
  | { kind: "stale" };

/**
 * What a refused frame address means: "stale" when it is the page's own origin (this window's
 * policy is from before a restart), "navigated" when the page tried to go somewhere else.
 */
export function refusedFrame(pageUrl: string, blocked: string): "stale" | "navigated" {
  try {
    const origin = new URL(pageUrl).origin;
    return blocked === origin || blocked.startsWith(`${origin}/`) ? "stale" : "navigated";
  } catch {
    return "navigated";
  }
}

export function PageFrame(props: {
  pageId: string;
  version: number;
  pageKind: Extract<PageKind, "html" | "pdf">;
  title: string;
}) {
  const [attempt, setAttempt] = useState(0);
  const [state, setState] = useState<State>({ kind: "loading" });
  const loads = useRef(frameLoads());
  const { connection } = useConnectionStatus();
  const online = connection === "open";

  // biome-ignore lint/correctness/useExhaustiveDependencies: `attempt` asks for a fresh address.
  useEffect(() => {
    let live = true;
    setState({ kind: "loading" });
    loads.current = frameLoads();
    frameUrl(props.pageId, props.version).then(
      ({ url }) => live && setState({ kind: "ready", url }),
      (error: unknown) =>
        live &&
        setState({
          kind: "failed",
          reason: error instanceof Error ? error.message : String(error),
        }),
    );
    return () => {
      live = false;
    };
  }, [props.pageId, props.version, attempt]);

  const shownUrl = state.kind === "ready" ? state.url : null;
  useEffect(() => {
    if (shownUrl === null) return;
    const onRefused = (event: SecurityPolicyViolationEvent) => {
      if (event.effectiveDirective !== "frame-src") return;
      setState({ kind: refusedFrame(shownUrl, event.blockedURI) });
    };
    document.addEventListener("securitypolicyviolation", onRefused);
    return () => document.removeEventListener("securitypolicyviolation", onRefused);
  }, [shownUrl]);

  if (state.kind === "stale") {
    return (
      <div
        role="alert"
        className="flex flex-1 flex-col items-start gap-3 p-6"
        data-testid="page-frame-stale"
      >
        <p className="text-body">{t("pages.reader.stale")}</p>
        <Button onClick={() => window.location.reload()} data-testid="page-frame-reload">
          {t("pages.reader.reload")}
        </Button>
      </div>
    );
  }

  const again = (
    <Button
      onClick={() => setAttempt((n) => n + 1)}
      disabled={!online}
      disabledReason={t("pages.offline")}
      data-testid="page-frame-again"
    >
      {state.kind === "navigated" ? t("pages.reader.loadAgain") : t("pages.reader.retry")}
    </Button>
  );

  if (state.kind === "navigated" || state.kind === "failed") {
    return (
      <div
        role="alert"
        className="flex flex-1 flex-col items-start gap-3 p-6"
        data-testid={state.kind === "navigated" ? "page-frame-stopped" : "page-frame-failed"}
      >
        <p className="flex items-start gap-2 text-body">
          <ShieldAlert
            className="mt-0.5 size-4 shrink-0 text-warning"
            strokeWidth={1.5}
            aria-hidden="true"
          />
          {state.kind === "navigated"
            ? t("pages.reader.navigated")
            : t("pages.reader.failed", { reason: state.reason })}
        </p>
        {again}
      </div>
    );
  }

  return (
    <div className="flex min-h-0 flex-1 flex-col gap-2">
      {props.pageKind === "html" ? (
        <p
          className="flex items-center gap-2 px-1 text-small text-muted"
          data-testid="page-frame-note"
        >
          <ShieldAlert className="size-4 shrink-0" strokeWidth={1.5} aria-hidden="true" />
          {t("pages.reader.frameNote")}
        </p>
      ) : null}
      {state.kind === "loading" ? (
        <Skeleton className="min-h-64 flex-1 rounded-card" />
      ) : (
        <iframe
          key={state.url}
          src={state.url}
          title={t("pages.reader.frameTitle", { title: props.title })}
          // A PDF needs the browser's own viewer, which a sandboxed frame does not get. Its
          // answer carries the same policy with scripts off (ADR 0023).
          {...(props.pageKind === "html" ? { sandbox: "allow-scripts" } : {})}
          referrerPolicy="no-referrer"
          allow=""
          className={cn("min-h-64 w-full flex-1 rounded-card border-0 bg-surface-1")}
          data-testid="page-frame"
          onLoad={() => {
            if (loads.current.onLoad() === "navigated") setState({ kind: "navigated" });
          }}
        />
      )}
    </div>
  );
}
