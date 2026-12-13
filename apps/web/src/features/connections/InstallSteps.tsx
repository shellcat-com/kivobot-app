import type { Connection } from "@kivobot/contracts";
import { Button, IconButton } from "@kivobot/ui";
import { Check, Copy } from "lucide-react";
import { useState } from "react";
import { t } from "../../copy/en";
import { BUILD_PRESETS, installInfo } from "./install";
import { providerName } from "./status";

/** A command with a Copy button. */
export function CopyCommand(props: { command: string }) {
  const [copied, setCopied] = useState(false);
  return (
    <div className="flex items-center gap-2 rounded-control bg-surface-3 py-1 pr-1 pl-3">
      <code className="min-w-0 flex-1 overflow-x-auto font-code text-code whitespace-pre">
        {props.command}
      </code>
      <IconButton
        label={copied ? t("connections.install.copied") : t("connections.install.copy")}
        onClick={() => {
          void navigator.clipboard?.writeText(props.command).then(() => {
            setCopied(true);
            setTimeout(() => setCopied(false), 1500);
          });
        }}
      >
        {copied ? (
          <Check className="size-4 text-success" strokeWidth={1.5} aria-hidden="true" />
        ) : (
          <Copy className="size-4" strokeWidth={1.5} aria-hidden="true" />
        )}
      </IconButton>
    </div>
  );
}

/** How to install a provider that is not on this Mac, then sign in and check again. */
export function InstallSteps(props: {
  connection: Pick<Connection, "kind" | "preset" | "label" | "displayName">;
  onRefresh?: () => void;
  refreshing?: boolean;
}) {
  const name = providerName(props.connection);
  const { command } = installInfo(props.connection);
  return (
    <div className="flex flex-col gap-3" data-testid="install-steps">
      <ol className="flex flex-col gap-3 text-small text-muted">
        <li className="flex flex-col gap-2">
          <span>
            <span className="pr-1 text-faint tabular-nums">1.</span>
            {command
              ? t("connections.install.step1", { provider: name })
              : t("connections.install.step1NoCommand", { provider: name })}
          </span>
          {command ? <CopyCommand command={command} /> : null}
        </li>
        <li>
          <span className="pr-1 text-faint tabular-nums">2.</span>
          {t("connections.install.step2", { provider: name })}
        </li>
        <li>
          <span className="pr-1 text-faint tabular-nums">3.</span>
          {t("connections.install.step3")}
        </li>
      </ol>
      {props.onRefresh ? (
        <div>
          <Button variant="secondary" busy={props.refreshing} onClick={props.onRefresh}>
            {t("connections.refresh")}
          </Button>
        </div>
      ) : null}
    </div>
  );
}

/** Every provider of this build with its install command. For "No providers found". */
export function InstallList(props: { onRefresh?: () => void; refreshing?: boolean }) {
  return (
    <div className="flex flex-col gap-3" data-testid="install-list">
      <ul className="flex flex-col gap-3">
        {BUILD_PRESETS.map((p) => {
          const { command } = installInfo({ kind: p.preset as never, preset: p.preset });
          return (
            <li key={p.preset} className="flex flex-col gap-1">
              <span className="text-small font-medium">{p.label}</span>
              {command ? (
                <CopyCommand command={command} />
              ) : (
                <span className="text-small text-muted">
                  {t("connections.install.step1NoCommand", { provider: p.label })}
                </span>
              )}
            </li>
          );
        })}
      </ul>
      <p className="text-small text-muted">{t("connections.install.thenSignIn")}</p>
      {props.onRefresh ? (
        <div>
          <Button variant="secondary" busy={props.refreshing} onClick={props.onRefresh}>
            {t("connections.refresh")}
          </Button>
        </div>
      ) : null}
    </div>
  );
}
