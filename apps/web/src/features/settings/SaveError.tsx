import { Button } from "@kivobot/ui";
import { t } from "../../copy/en";

/** "Could not save" with Retry, under the row that failed. */
export function SaveError(props: { error: string | null; onRetry: () => void }) {
  if (!props.error) return null;
  return (
    <div role="alert" className="flex items-center gap-2 text-small text-danger">
      <span className="min-w-0 flex-1">{t("settings.couldNotSave", { reason: props.error })}</span>
      <Button variant="text" onClick={props.onRetry}>
        {t("settings.retry")}
      </Button>
    </div>
  );
}
