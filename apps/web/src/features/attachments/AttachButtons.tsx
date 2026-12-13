import { detectPlatform, IconButton } from "@kivobot/ui";
import { Camera, Paperclip } from "lucide-react";
import { useEffect, useRef } from "react";
import { t } from "../../copy/en";
import { addFiles, snapshot, useAttachments } from "./store";

/**
 * The paperclip (a file picker) and, on a Mac, the camera (snapshot a window). They sit at
 * the left of the message box.
 */
export function AttachButtons(props: {
  botId: string;
  botName: string;
  disabled: boolean;
  disabledReason?: string;
}) {
  const input = useRef<HTMLInputElement>(null);
  const capturing = useAttachments((s) => s.capturing[props.botId] ?? false);
  const pickRequest = useAttachments((s) => s.pickRequests[props.botId] ?? 0);
  const mac = detectPlatform() === "mac";

  // The palette's "Attach files" opens the picker. It never opens by itself on load.
  const seen = useRef(pickRequest);
  useEffect(() => {
    if (pickRequest !== seen.current) {
      seen.current = pickRequest;
      input.current?.click();
    }
  }, [pickRequest]);

  return (
    <div className="flex shrink-0 items-center">
      <input
        ref={input}
        type="file"
        multiple
        hidden
        data-testid="attachment-input"
        onChange={(e) => {
          const files = [...(e.target.files ?? [])];
          e.target.value = "";
          if (files.length > 0) addFiles(props.botId, files);
        }}
      />
      <IconButton
        label={t("attachments.attachFor", { name: props.botName })}
        data-testid="attach-files"
        disabled={props.disabled}
        disabledReason={props.disabledReason}
        onClick={() => input.current?.click()}
      >
        <Paperclip className="size-4" strokeWidth={1.5} aria-hidden="true" />
      </IconButton>
      {mac ? (
        <IconButton
          label={t("attachments.snapshot")}
          data-testid="snapshot-window"
          busy={capturing}
          disabled={props.disabled}
          disabledReason={props.disabledReason}
          onClick={() => void snapshot(props.botId)}
        >
          <Camera className="size-4" strokeWidth={1.5} aria-hidden="true" />
        </IconButton>
      ) : null}
    </div>
  );
}
