import { Button } from "@kivobot/ui";
import { ArrowDown } from "lucide-react";
import { t } from "../../../copy/en";

/** "Jump to latest", shown when the reader is not at the end. */
export function ScrollToEnd(props: { onClick: () => void }) {
  return (
    <div className="pointer-events-none absolute inset-x-0 bottom-3 flex justify-center">
      <Button
        data-testid="scroll-to-end"
        className="pointer-events-auto shadow-1"
        icon={<ArrowDown className="size-4" strokeWidth={1.5} aria-hidden="true" />}
        onClick={props.onClick}
      >
        {t("chat.jumpToLatest")}
      </Button>
    </div>
  );
}
