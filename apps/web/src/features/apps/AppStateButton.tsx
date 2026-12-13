import type { AppInfo } from "@kivobot/contracts";
import { Button, cn, Spinner } from "@kivobot/ui";
import { Check, TriangleAlert } from "lucide-react";
import { useState } from "react";
import { t } from "../../copy/en";
import { type ButtonState, buttonState, usesToken } from "./catalog";
import { appsUi, openApps } from "./ui";
import { connectApp, useOnline } from "./useApps";

/**
 * The one button of an app row (master plan 8.9): Connect, Connecting with a spinner,
 * Connected with a check, and Reconnect with a warning mark. It keeps one width in every
 * state. A Mac app and a token app open the detail view first, where the macOS prompt is
 * explained or the token goes in; `direct` skips that when the button is in the detail view.
 */
export function AppStateButton(props: { app: AppInfo; direct?: boolean; className?: string }) {
  const { app } = props;
  const online = useOnline();
  const [sending, setSending] = useState(false);
  const state: ButtonState = sending ? "connecting" : buttonState(app);
  const needsDetail = !props.direct && (app.kind === "mac" || usesToken(app));
  const tokenStep = props.direct && usesToken(app);

  async function act() {
    if (state === "connected" || needsDetail || tokenStep) {
      openApps({ kind: "detail", appId: app.id });
      return;
    }
    setSending(true);
    try {
      await connectApp(app);
      // From a row or a card, a sign-in on a page opens the detail view, where "Open the
      // sign-in page again" is at hand if the browser blocked the new tab.
      if (!props.direct && appsUi().signIn[app.id]) openApps({ kind: "detail", appId: app.id });
    } finally {
      setSending(false);
    }
  }

  const labels: Record<ButtonState, string> = {
    connect: t("apps.state.connectLabel", { name: app.name }),
    connecting: t("apps.state.connectingLabel", { name: app.name }),
    connected: t("apps.state.connectedLabel", { name: app.name }),
    reconnect: t("apps.state.reconnectLabel", { name: app.name }),
    tryAgain: t("apps.state.tryAgainLabel", { name: app.name }),
  };
  const icon =
    state === "connecting" ? (
      <Spinner />
    ) : state === "connected" ? (
      <Check className="size-4 text-success" strokeWidth={2} aria-hidden="true" />
    ) : state === "reconnect" || state === "tryAgain" ? (
      <TriangleAlert className="size-4 text-warning" strokeWidth={1.5} aria-hidden="true" />
    ) : null;
  const reason = !online
    ? t("apps.readOnly")
    : state === "connecting"
      ? t("apps.state.connectingReason")
      : undefined;

  return (
    <Button
      variant={state === "connected" ? "text" : "secondary"}
      icon={icon}
      aria-label={labels[state]}
      data-state={state}
      data-testid={`app-button-${app.id}`}
      disabled={reason !== undefined}
      {...(reason ? { disabledReason: reason } : {})}
      onClick={(e) => {
        e.stopPropagation();
        void act();
      }}
      // One width in every state (DESIGN.md: a connection button keeps a fixed width).
      // Connected reads at a glance: a soft success tint and hairline, with the check.
      className={cn(
        "w-(--state-button-width) shrink-0 overflow-hidden",
        state === "connected" &&
          "bg-[color-mix(in_srgb,var(--success)_12%,transparent)]! shadow-[inset_0_0_0_1px_color-mix(in_srgb,var(--success)_40%,transparent)] hover:bg-[color-mix(in_srgb,var(--success)_20%,transparent)]!",
        props.className,
      )}
    >
      <span className="truncate">{t(`apps.state.${state}`)}</span>
    </Button>
  );
}
