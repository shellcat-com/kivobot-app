import { KeyRound, RefreshCw, WifiOff } from "lucide-react";
import { t } from "../../copy/en";
import { useConnectionStatus } from "../../hooks";

/**
 * The daemon-unreachable state (master plan 5.2): a banner that says what happened. While
 * it shows, the roster is dimmed and actions that need the daemon are disabled with a
 * reason. History stays readable.
 */
export function ConnectionBanner() {
  const { connection, ready } = useConnectionStatus();
  if (connection === "open") return null;
  if (connection === "connecting" && !ready) return null;
  const signedOut = connection === "signed_out";
  const Icon = signedOut ? KeyRound : connection === "offline" ? WifiOff : RefreshCw;
  return (
    <div
      role="status"
      data-testid="connection-banner"
      className="flex items-start gap-2 border-b border-border bg-surface-2 px-4 py-2 text-small"
    >
      <Icon className="mt-0.5 size-4 shrink-0 text-warning" strokeWidth={1.5} aria-hidden="true" />
      <div className="flex flex-col">
        <span className="font-medium text-fg">
          {signedOut ? t("shell.banner.signedOutTitle") : t("shell.banner.offlineTitle")}
        </span>
        <span className="text-muted">
          {signedOut ? t("shell.banner.signedOutBody") : t("shell.banner.offlineBody")}
        </span>
      </div>
    </div>
  );
}
