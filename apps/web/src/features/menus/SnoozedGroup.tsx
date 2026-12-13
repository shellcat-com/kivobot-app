import type { Bot } from "@kivobot/contracts";
import { t } from "../../copy/en";
import { useConnectionStatus } from "../../hooks";
import { RosterSection } from "../shell/RosterSection";
import { shell, useShell } from "../shell/store";

/**
 * Snoozed bots at the end of the roster (the shell's `snoozedGroup` slot). The group starts
 * closed and shows its count. Each row carries a clock and its wake time (RowMark).
 */
export function SnoozedGroup({ bots }: { bots: Bot[] }) {
  const selectedId = useShell((s) => s.selectedBotId);
  const { connection } = useConnectionStatus();
  const sorted = [...bots].sort((a, b) =>
    (a.snoozedUntil ?? "").localeCompare(b.snoozedUntil ?? ""),
  );
  return (
    <div data-testid="snoozed-group">
      <RosterSection
        title={t("menus.snoozedGroup")}
        bots={sorted}
        selectedId={selectedId}
        dimmed={connection !== "open"}
        collapsible
        onOpen={(id) => shell().openBot(id)}
      />
    </div>
  );
}
