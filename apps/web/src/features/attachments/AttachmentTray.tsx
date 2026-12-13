import { IconButton } from "@kivobot/ui";
import { FileText, X } from "lucide-react";
import { t } from "../../copy/en";
import { displayName, sizeLabel } from "./api";
import { type DraftAttachment, removeDraft, useAttachments } from "./store";

const EMPTY: DraftAttachment[] = [];

/**
 * The attachments of the draft, as chips above the message box: a thumbnail for a picture or
 * a file mark, the name and size on one line, and Remove.
 */
export function AttachmentTray(props: { botId: string }) {
  const items = useAttachments((s) => s.drafts[props.botId] ?? EMPTY);
  const capturing = useAttachments((s) => s.capturing[props.botId] ?? false);
  const announcement = useAttachments((s) => s.announcements[props.botId] ?? "");
  // The live region stays mounted, so a screen reader hears each file become attached.
  const live = (
    <p className="sr-only" aria-live="polite" data-testid="attachment-announcer">
      {announcement}
    </p>
  );
  if (items.length === 0 && !capturing) return live;
  return (
    <>
      {live}
      <ul className="flex flex-wrap gap-1.5 px-1 pt-1" data-testid="attachment-tray">
        {items.map((item) => (
          <li
            key={item.key}
            data-testid="attachment-chip"
            data-status={item.status}
            className="flex h-10 max-w-full min-w-0 items-center gap-2 rounded-control bg-surface-3 py-1 pr-0.5 pl-1"
          >
            {item.kind === "image" && item.previewUrl ? (
              <img
                src={item.previewUrl}
                alt=""
                className="size-8 shrink-0 rounded-[4px] object-cover"
                draggable={false}
              />
            ) : (
              <span className="flex size-8 shrink-0 items-center justify-center rounded-[4px] bg-surface-2 text-muted">
                <FileText className="size-4" strokeWidth={1.5} aria-hidden="true" />
              </span>
            )}
            <span className="flex min-w-0 items-baseline gap-1.5 whitespace-nowrap">
              <span className="max-w-48 truncate text-small text-fg">{displayName(item.name)}</span>
              <span className="text-caption text-muted tabular-nums">
                {item.status === "uploading" ? t("attachments.uploading") : sizeLabel(item.bytes)}
              </span>
            </span>
            <IconButton
              label={t("attachments.remove", { name: displayName(item.name) })}
              data-testid="attachment-remove"
              className="size-8!"
              onClick={() => removeDraft(props.botId, item.key)}
            >
              <X className="size-3.5" strokeWidth={1.5} aria-hidden="true" />
            </IconButton>
          </li>
        ))}
        {capturing ? (
          <li
            className="flex h-10 items-center rounded-control bg-surface-3 px-3 text-caption text-muted"
            data-testid="snapshot-waiting"
            role="status"
          >
            {t("attachments.snapshotWaiting")}
          </li>
        ) : null}
      </ul>
    </>
  );
}
