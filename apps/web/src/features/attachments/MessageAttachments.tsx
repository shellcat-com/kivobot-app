import type { Attachment } from "@kivobot/contracts";
import { Button, buttonClass, Dialog, detectPlatform, IconButton, Tooltip } from "@kivobot/ui";
import { Download, FileText, FolderSearch } from "lucide-react";
import { useState } from "react";
import { t } from "../../copy/en";
import { attachmentUrl, displayName, revealAttachment, sizeLabel } from "./api";

/**
 * The attachments of a sent message, at the right above it. Pictures are thumbnails that
 * open larger in a dialog. Files are rows with Reveal in Finder (on a Mac) and Download.
 */
export function MessageAttachments(props: { botId: string; attachments: readonly Attachment[] }) {
  const [open, setOpen] = useState<Attachment | null>(null);
  const images = props.attachments.filter((a) => a.kind === "image");
  const files = props.attachments.filter((a) => a.kind === "file");
  const label =
    props.attachments.length === 1
      ? t("attachments.inMessageOne")
      : t("attachments.inMessage", { n: props.attachments.length });
  return (
    <div
      data-testid="message-attachments"
      className="flex max-w-[min(85%,var(--reading-width))] flex-col items-end gap-1.5 self-end"
    >
      <span className="sr-only">{label}</span>
      {images.length > 0 ? (
        <ul className="flex flex-wrap justify-end gap-1.5">
          {images.map((image) => (
            <li key={image.id}>
              <button
                type="button"
                data-testid="message-image"
                aria-label={t("attachments.openImage", { name: displayName(image.name) })}
                className="block overflow-hidden rounded-card bg-surface-3"
                onClick={() => setOpen(image)}
              >
                <img
                  src={attachmentUrl(props.botId, image.id)}
                  alt={t("attachments.imageAlt", { name: displayName(image.name) })}
                  loading="lazy"
                  draggable={false}
                  className="block max-h-40 max-w-60 object-cover"
                />
              </button>
            </li>
          ))}
        </ul>
      ) : null}
      {files.map((file) => (
        <FileRow key={file.id} botId={props.botId} file={file} />
      ))}
      <ImageViewer botId={props.botId} image={open} onClose={() => setOpen(null)} />
    </div>
  );
}

function DownloadLink(props: { botId: string; file: Attachment; square?: boolean }) {
  const link = (
    <a
      href={attachmentUrl(props.botId, props.file.id, true)}
      download={displayName(props.file.name)}
      aria-label={
        props.square
          ? t("attachments.downloadName", { name: displayName(props.file.name) })
          : undefined
      }
      className={buttonClass(props.square ? "text" : "secondary", "md", props.square)}
    >
      <Download className="size-4" strokeWidth={1.5} aria-hidden="true" />
      {props.square ? null : t("attachments.download")}
    </a>
  );
  return props.square ? (
    <Tooltip content={t("attachments.downloadName", { name: displayName(props.file.name) })}>
      {link}
    </Tooltip>
  ) : (
    link
  );
}

function RevealButton(props: { botId: string; file: Attachment; square?: boolean }) {
  const [failed, setFailed] = useState(false);
  const mac = detectPlatform() === "mac";
  const name = displayName(props.file.name);
  const revealLabel = mac ? t("attachments.reveal") : t("attachments.revealFolder");
  const revealName = mac
    ? t("attachments.revealName", { name })
    : t("attachments.revealFolderName", { name });
  const failLabel = mac
    ? t("attachments.couldNotReveal", { name })
    : t("attachments.couldNotRevealFolder", { name });
  const reveal = () =>
    void revealAttachment(props.botId, props.file.id).then((ok) => setFailed(!ok));
  return (
    <>
      {props.square ? (
        <IconButton label={revealName} onClick={reveal}>
          <FolderSearch className="size-4" strokeWidth={1.5} aria-hidden="true" />
        </IconButton>
      ) : (
        <Button
          icon={<FolderSearch className="size-4" strokeWidth={1.5} aria-hidden="true" />}
          onClick={reveal}
        >
          {revealLabel}
        </Button>
      )}
      {failed ? (
        <span role="alert" className="text-caption text-danger">
          {failLabel}
        </span>
      ) : null}
    </>
  );
}

function FileRow(props: { botId: string; file: Attachment }) {
  const { file } = props;
  return (
    <div
      data-testid="message-file"
      className="flex max-w-full min-w-0 items-center gap-2 rounded-card bg-surface-3 py-1 pr-1 pl-2"
    >
      <FileText className="size-4 shrink-0 text-muted" strokeWidth={1.5} aria-hidden="true" />
      <span className="min-w-0 truncate text-small">{displayName(file.name)}</span>
      <span className="shrink-0 text-caption text-muted tabular-nums">{sizeLabel(file.bytes)}</span>
      <span className="flex shrink-0 items-center">
        <RevealButton botId={props.botId} file={file} square />
        <DownloadLink botId={props.botId} file={file} square />
      </span>
    </div>
  );
}

/** A picture, as large as the window allows, with its name, size, and two actions. */
function ImageViewer(props: { botId: string; image: Attachment | null; onClose: () => void }) {
  const { image } = props;
  return (
    <Dialog
      open={image !== null}
      onOpenChange={(open) => {
        if (!open) props.onClose();
      }}
      title={image ? displayName(image.name) : ""}
      description={image ? sizeLabel(image.bytes) : undefined}
      closeLabel={t("attachments.close")}
      className="w-[min(92vw,1100px)]"
      footer={
        image ? (
          <>
            <RevealButton botId={props.botId} file={image} />
            <DownloadLink botId={props.botId} file={image} />
          </>
        ) : null
      }
    >
      {image ? (
        <img
          data-testid="image-viewer"
          src={attachmentUrl(props.botId, image.id)}
          alt={t("attachments.imageAlt", { name: displayName(image.name) })}
          className="mx-auto block max-h-[70dvh] max-w-full rounded-card object-contain"
        />
      ) : null}
    </Dialog>
  );
}
