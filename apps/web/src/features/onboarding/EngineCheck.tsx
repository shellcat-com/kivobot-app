import { Button, StatusDot } from "@kivobot/ui";
import { Gift, LogIn } from "lucide-react";
import { useMemo, useState } from "react";
import { t } from "../../copy/en";
import { isReady, useConnections } from "../../hooks";
import { useRefresh } from "../connections/actions";
import { FreeModelSetup } from "../connections/FreeModelSetup";
import { InstallSteps } from "../connections/InstallSteps";
import { ProviderIcon } from "../connections/ProviderRow";
import { providerName, providerOrder, statusLine, statusTone } from "../connections/status";
import { shell } from "../shell/store";

/** The agents T40 added. First run lists one only once it is installed, to stay short. */
const LATER_AGENTS: readonly string[] = [
  "gemini",
  "goose",
  "qwen",
  "kimi",
  "copilot",
  "kiro",
  "antigravity",
  "hermes",
];

/**
 * Which agent programs are on this Mac. With none ready it shows how to install one and
 * sign in, and a Refresh button (J1).
 */
export function EngineCheck() {
  const { connections } = useConnections();
  // The agents T40 added show here only once installed, so a new user sees a short list.
  const ordered = useMemo(
    () =>
      [...connections]
        .filter((c) => c.state !== "not_installed" || !LATER_AGENTS.includes(c.preset ?? ""))
        .sort(providerOrder),
    [connections],
  );
  const { refresh, busy, error } = useRefresh();
  const anyReady = ordered.some(isReady);
  const [freeSetup, setFreeSetup] = useState(false);
  return (
    <div className="flex flex-col gap-4" data-testid="engine-check">
      <ul className="flex flex-col gap-1">
        {ordered.map((c) => (
          <li
            key={c.id}
            className="flex flex-col gap-2 rounded-card bg-surface-2 px-3 py-2.5"
            data-testid="engine-row"
            data-state={c.state}
          >
            <div className="flex items-center gap-3">
              <ProviderIcon />
              <span className="flex min-w-0 flex-1 flex-col">
                <span className="text-body font-medium">{providerName(c)}</span>
                <StatusDot tone={statusTone(c)} label={statusLine(c)} />
              </span>
              {c.state === "needs_sign_in" ? (
                <Button
                  variant="secondary"
                  icon={<LogIn className="size-4" strokeWidth={1.5} aria-hidden="true" />}
                  onClick={() => shell().openSignIn(c.id)}
                >
                  {t("onboarding.engines.signIn")}
                </Button>
              ) : null}
            </div>
            {!anyReady && c.state === "not_installed" ? (
              <div className="pl-8">
                <InstallSteps connection={c} />
              </div>
            ) : null}
          </li>
        ))}
      </ul>
      {ordered.length === 0 ? (
        <p className="text-small text-muted">{t("onboarding.engines.none")}</p>
      ) : null}
      {!anyReady ? (
        <div className="flex flex-col items-start gap-2">
          <Button
            variant="primary"
            icon={<Gift className="size-4" strokeWidth={1.5} aria-hidden="true" />}
            onClick={() => setFreeSetup(true)}
            data-testid="engines-free-setup"
          >
            {t("providerSetup.onboarding.free")}
          </Button>
          <p className="text-small text-muted">{t("onboarding.engines.noneReady")}</p>
          <Button
            variant="secondary"
            busy={busy}
            onClick={() => void refresh()}
            data-testid="engines-refresh"
          >
            {t("onboarding.engines.refresh")}
          </Button>
        </div>
      ) : null}
      {error ? (
        <p role="alert" className="text-small text-danger">
          {t("onboarding.engines.refreshFailed", { reason: error })}
        </p>
      ) : null}
      <FreeModelSetup open={freeSetup} onOpenChange={setFreeSetup} context="onboarding" />
    </div>
  );
}
