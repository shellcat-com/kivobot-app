import type { Connection } from "@kivobot/contracts";
import { Badge, cn, StatusDot, Switch } from "@kivobot/ui";
import { Cpu } from "lucide-react";
import { t } from "../../copy/en";
import { isUntested, providerName, statusLine, statusTone } from "./status";

/** A neutral icon for every provider. No logos (master plan 7.2 rule 6). */
export function ProviderIcon(props: { className?: string }) {
  return (
    <Cpu
      className={cn("size-5 shrink-0 text-muted", props.className)}
      strokeWidth={1.5}
      aria-hidden="true"
    />
  );
}

/** One provider on the left of the Providers card: icon, name, version, status, switch. */
export function ProviderRow(props: {
  connection: Connection;
  selected: boolean;
  disabled?: boolean;
  onSelect: () => void;
  onToggle: (enabled: boolean) => void;
}) {
  const c = props.connection;
  const name = providerName(c);
  return (
    <li
      data-testid="provider-row"
      data-connection-id={c.id}
      data-state={c.state}
      className={cn(
        "flex items-start gap-2 border-b border-border px-4 py-3",
        props.selected ? "bg-surface-3" : "hover:bg-(--hover-wash)",
      )}
    >
      <button
        type="button"
        aria-current={props.selected ? "true" : undefined}
        onClick={props.onSelect}
        className="flex min-w-0 flex-1 items-start gap-3 rounded-control text-left"
      >
        <ProviderIcon className="mt-0.5" />
        <span className="flex min-w-0 flex-col gap-0.5">
          <span className="flex flex-wrap items-baseline gap-x-2">
            <span className="text-body font-medium">{name}</span>
            {c.version ? (
              <span className="font-code text-code text-faint">v{c.version}</span>
            ) : null}
            {isUntested(c) ? (
              <Badge className="font-normal">{t("connections.untested")}</Badge>
            ) : null}
          </span>
          <StatusDot
            tone={statusTone(c)}
            label={statusLine(c, { short: true })}
            className="items-start [&>span:first-child]:mt-1.5"
          />
          {!c.enabled ? (
            <span className="text-small text-faint">{t("connections.offShort")}</span>
          ) : null}
        </span>
      </button>
      <Switch
        checked={c.enabled}
        disabled={props.disabled}
        aria-label={t("connections.useProvider", { provider: name })}
        onCheckedChange={props.onToggle}
        className="mt-0.5"
      />
    </li>
  );
}
