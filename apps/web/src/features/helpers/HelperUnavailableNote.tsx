import { Button } from "@kivobot/ui";
import { Unplug } from "lucide-react";
import { t } from "../../copy/en";
import type { ItemRendererProps } from "../chat";
import { openProviders } from "./nav";

/**
 * A named provider could not take a helper (master plan 4.20): the reason, and "Connect
 * provider", which opens Settings at Providers. `ref` is the provider's connection id.
 */
export function HelperUnavailableNote({ item }: ItemRendererProps<"note">) {
  return (
    <div
      data-testid="note"
      data-note={item.note}
      data-connection={item.ref ?? undefined}
      className="flex max-w-(--reading-width) flex-wrap items-center gap-x-3 gap-y-2 rounded-card bg-surface-2 px-3 py-2 text-small text-fg"
    >
      <span className="flex min-w-0 flex-1 basis-56 items-start gap-2">
        <Unplug
          className="mt-0.5 size-4 shrink-0 text-warning"
          strokeWidth={1.5}
          aria-hidden="true"
        />
        <span className="min-w-0 [overflow-wrap:anywhere]">
          {item.text || t("helpers.unavailable.fallback")}
        </span>
      </span>
      <Button data-testid="connect-provider" onClick={() => openProviders(item.ref)}>
        {t("helpers.unavailable.connect")}
      </Button>
    </div>
  );
}
