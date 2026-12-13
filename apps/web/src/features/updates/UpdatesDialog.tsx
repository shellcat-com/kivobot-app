import { Dialog } from "@kivobot/ui";
import { useEffect, useState } from "react";
import { t } from "../../copy/en";
import { useConnectionStatus } from "../../hooks";
import { closeUpdates, hostMounted, loadUpdates, newHostId, useUpdates } from "./store";
import { UpdateList, UpdatesFooter } from "./UpdateList";

/**
 * The Updates dialog (M2, T51): from Your menu, Settings → Updates, a provider's Update
 * button, and "Check for updates" in the palette. Mounted once, in the app shell's overlays;
 * without a host, `openUpdates` opens Settings → Updates instead.
 */
export function UpdatesDialog() {
  const [id] = useState(newHostId);
  const drawn = useUpdates((s) => s.host === id);
  const open = useUpdates((s) => s.open) && drawn;
  const { connection } = useConnectionStatus();
  useEffect(() => hostMounted(id), [id]);
  useEffect(() => {
    if (open && connection === "open") void loadUpdates();
  }, [open, connection]);
  if (!drawn) return null;
  return (
    <Dialog
      open={open}
      onOpenChange={(next) => {
        if (!next) closeUpdates();
      }}
      title={t("agentUpdates.title")}
      description={t("agentUpdates.description")}
      closeLabel={t("agentUpdates.close")}
      footer={<UpdatesFooter />}
    >
      <div data-testid="updates-dialog">
        <UpdateList />
      </div>
    </Dialog>
  );
}
