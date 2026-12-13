import { Paperclip } from "lucide-react";
import {
  type ClipboardEvent,
  type ReactNode,
  type RefObject,
  useCallback,
  useEffect,
  useState,
} from "react";
import { createPortal } from "react-dom";
import { t } from "../../copy/en";
import { addFiles } from "./store";

/**
 * Stops a file dropped anywhere outside the chat from opening in the tab and leaving the
 * app. Installed once, from register.ts.
 */
export function guardWindowDrops(target: Window): void {
  const guard = (event: DragEvent) => {
    if (hasFiles(event) && !event.defaultPrevented) event.preventDefault();
  };
  target.addEventListener("dragover", guard);
  target.addEventListener("drop", guard);
}

function hasFiles(event: DragEvent): boolean {
  return [...(event.dataTransfer?.types ?? [])].includes("Files");
}

/** The files of a drop, and the names of any folders in it. */
export function filesOfDrop(data: DataTransfer): { files: File[]; folders: string[] } {
  const files: File[] = [];
  const folders: string[] = [];
  const items = [...(data.items ?? [])];
  if (items.length > 0) {
    for (const item of items) {
      if (item.kind !== "file") continue;
      const entry = item.webkitGetAsEntry?.();
      const file = item.getAsFile();
      if (entry?.isDirectory) folders.push(entry.name || file?.name || "");
      else if (file) files.push(file);
    }
    return { files, folders };
  }
  return { files: [...(data.files ?? [])], folders };
}

/**
 * Drag and drop onto the whole chat, and paste into the message box. While files are dragged
 * over the chat, a sheet over it says where they go. `anchor` is any element inside the
 * chat view; the drop area is the chat view around it.
 */
export function useDropAndPaste(
  botId: string,
  botName: string,
  anchor: RefObject<HTMLElement | null>,
  enabled: boolean,
): { overlay: ReactNode; onPaste: (event: ClipboardEvent<HTMLTextAreaElement>) => void } {
  const [rect, setRect] = useState<DOMRect | null>(null);

  useEffect(() => {
    if (!enabled) return;
    const area = anchor.current?.closest<HTMLElement>('[data-testid="chat-view"]');
    if (!area) return;
    let depth = 0;
    const onEnter = (event: DragEvent) => {
      if (!hasFiles(event)) return;
      event.preventDefault();
      depth++;
      setRect(area.getBoundingClientRect());
    };
    const onOver = (event: DragEvent) => {
      if (!hasFiles(event)) return;
      event.preventDefault();
      if (event.dataTransfer) event.dataTransfer.dropEffect = "copy";
    };
    const onLeave = (event: DragEvent) => {
      if (!hasFiles(event)) return;
      depth = Math.max(0, depth - 1);
      if (depth === 0) setRect(null);
    };
    const onDrop = (event: DragEvent) => {
      if (!hasFiles(event) || !event.dataTransfer) return;
      event.preventDefault();
      depth = 0;
      setRect(null);
      const { files, folders } = filesOfDrop(event.dataTransfer);
      if (files.length > 0 || folders.length > 0) addFiles(botId, files, folders);
    };
    area.addEventListener("dragenter", onEnter);
    area.addEventListener("dragover", onOver);
    area.addEventListener("dragleave", onLeave);
    area.addEventListener("drop", onDrop);
    return () => {
      area.removeEventListener("dragenter", onEnter);
      area.removeEventListener("dragover", onOver);
      area.removeEventListener("dragleave", onLeave);
      area.removeEventListener("drop", onDrop);
      setRect(null);
    };
  }, [anchor, botId, enabled]);

  const onPaste = useCallback(
    (event: ClipboardEvent<HTMLTextAreaElement>) => {
      if (!enabled) return;
      const files = [...(event.clipboardData?.files ?? [])];
      if (files.length === 0) return;
      // A copied file also puts its name on the clipboard as text; that name is not pasted.
      // A copied web page (HTML with a picture) still pastes its text.
      const types = [...(event.clipboardData?.types ?? [])];
      if (!types.includes("text/html")) event.preventDefault();
      addFiles(botId, files);
    },
    [botId, enabled],
  );

  const overlay =
    rect && typeof document !== "undefined"
      ? createPortal(
          <div
            data-testid="attachment-drop"
            aria-hidden="true"
            className="kv-fade pointer-events-none fixed z-30 flex items-center justify-center p-6"
            style={{ top: rect.top, left: rect.left, width: rect.width, height: rect.height }}
          >
            <div className="flex h-full w-full flex-col items-center justify-center gap-2 rounded-card border-2 border-dashed border-accent bg-surface-1/90 text-center text-body text-fg">
              <Paperclip className="size-5 text-accent" strokeWidth={1.5} />
              <p className="max-w-80">{t("attachments.dropHere", { name: botName })}</p>
            </div>
          </div>,
          document.body,
        )
      : null;

  return { overlay, onPaste };
}
