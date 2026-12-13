import type { Change } from "@kivobot/contracts";
import { Toast } from "@kivobot/ui";
import { useEffect, useState } from "react";
import { onLive } from "../../client/live";
import { call } from "../../client/rpc";
import { t } from "../../copy/en";
import { shell } from "../shell/store";

/** Takes one KivoBot action back and says how it went in a short notice. */
export async function undoChange(change: Pick<Change, "id" | "title">): Promise<boolean> {
  try {
    await call("changes.undo", { id: change.id });
    shell().notify(t("undo.notice.undone", { title: change.title }));
    return true;
  } catch (e) {
    shell().notify(t("undo.notice.failed", { reason: e instanceof Error ? e.message : String(e) }));
    return false;
  }
}

/**
 * The Undo notice of a KivoBot action (T39): a bot's settings, a memory file, a routine, or a
 * removed provider. Every page shows it until the change's `noticeUntil`, ten seconds.
 */
export function ChangeNotices() {
  const [changes, setChanges] = useState<Change[]>([]);
  useEffect(
    () =>
      onLive((event) => {
        if (event.type !== "change.recorded") return;
        const { change } = event;
        if (Date.parse(change.noticeUntil) <= Date.now()) return;
        setChanges((list) => [...list.filter((c) => c.id !== change.id), change].slice(-3));
      }),
    [],
  );
  const drop = (id: string) => setChanges((list) => list.filter((c) => c.id !== id));
  return changes.map((change) => (
    <Toast
      key={`change-${change.id}`}
      open
      title={change.title}
      closeLabel={t("shell.dismiss")}
      duration={Math.max(1_000, Date.parse(change.noticeUntil) - Date.now())}
      action={{
        label: t("undo.notice.undo"),
        altText: t("undo.notice.undoLabel", { title: change.title }),
        onAction: () => {
          drop(change.id);
          void undoChange(change);
        },
      }}
      onOpenChange={(open) => {
        if (!open) drop(change.id);
      }}
    />
  ));
}
