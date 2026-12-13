import { Button, IconButton } from "@kivobot/ui";
import { MonitorX, X } from "lucide-react";
import { useState } from "react";
import { t } from "../../copy/en";
import { openScreenSettings } from "./api";
import { dismissPermission, dismissProblems, useAttachments } from "./store";

const NONE: string[] = [];

/**
 * Under the message box: what went wrong with a file, in words, and the Screen Recording
 * notice with a button to the right System Settings page.
 */
export function AttachmentNotices(props: { botId: string }) {
  const problems = useAttachments((s) => s.problems[props.botId] ?? NONE);
  const permission = useAttachments((s) => s.needsPermission[props.botId] ?? false);
  const [openFailed, setOpenFailed] = useState(false);
  return (
    <>
      {problems.length > 0 ? (
        <div
          role="alert"
          data-testid="attachment-problems"
          className="flex items-start gap-2 px-2 text-caption text-danger"
        >
          <ul className="flex min-w-0 flex-1 flex-col gap-0.5 pt-1.5">
            {problems.map((line, i) => (
              // biome-ignore lint/suspicious/noArrayIndexKey: the same words may repeat.
              <li key={i}>{line}</li>
            ))}
          </ul>
          <IconButton label={t("attachments.dismiss")} onClick={() => dismissProblems(props.botId)}>
            <X className="size-3.5" strokeWidth={1.5} aria-hidden="true" />
          </IconButton>
        </div>
      ) : null}
      {permission ? (
        <section
          role="alert"
          aria-labelledby={`screen-permission-${props.botId}`}
          data-testid="screen-permission"
          className="flex flex-col gap-2 rounded-card bg-surface-2 p-3"
        >
          <div className="flex items-start gap-2">
            <MonitorX
              className="mt-0.5 size-4 shrink-0 text-warning"
              strokeWidth={1.5}
              aria-hidden="true"
            />
            <div className="flex min-w-0 flex-1 flex-col gap-1">
              <h3 id={`screen-permission-${props.botId}`} className="text-body font-semibold">
                {t("attachments.permission.title")}
              </h3>
              <p className="text-small text-muted">{t("attachments.permission.body")}</p>
              {openFailed ? (
                <p className="text-small text-danger">{t("attachments.permission.couldNotOpen")}</p>
              ) : null}
            </div>
            <IconButton
              label={t("attachments.dismiss")}
              onClick={() => dismissPermission(props.botId)}
            >
              <X className="size-3.5" strokeWidth={1.5} aria-hidden="true" />
            </IconButton>
          </div>
          <div className="flex justify-end">
            <Button
              variant="primary"
              data-testid="open-screen-settings"
              onClick={() => void openScreenSettings().then((ok) => setOpenFailed(!ok))}
            >
              {t("attachments.permission.open")}
            </Button>
          </div>
        </section>
      ) : null}
    </>
  );
}
