import { Button, Dialog, DialogClose } from "@kivobot/ui";
import { Square } from "lucide-react";
import { useEffect, useState } from "react";
import { call } from "../../client/rpc";
import { t } from "../../copy/en";
import { shell } from "../shell/store";
import { stopAllStep, useBoardUi } from "./ui";
import type { BoardStatus } from "./useBoard";

/** `app.stopAll`, with a notice that says how many runs stopped. */
export function stopAllRuns(): Promise<void> {
  return call("app.stopAll", {}).then(
    (r) => {
      shell().notify(
        r.stopped === 1 ? t("board.stopAllDoneOne") : t("board.stopAllDone", { count: r.stopped }),
      );
    },
    (e: unknown) => {
      shell().notify(
        t("board.couldNotStopAll", { reason: e instanceof Error ? e.message : String(e) }),
      );
    },
  );
}

/** The confirm step: it names how many runs will stop. */
export function StopAllDialog(props: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  count: number;
}) {
  const [busy, setBusy] = useState(false);
  const one = props.count === 1;
  return (
    <Dialog
      open={props.open}
      onOpenChange={props.onOpenChange}
      title={one ? t("board.stopAllTitleOne") : t("board.stopAllTitle", { count: props.count })}
      description={t("board.stopAllBody")}
      footer={
        <>
          <DialogClose asChild>
            <Button variant="secondary">{t("board.stopAllCancel")}</Button>
          </DialogClose>
          <Button
            variant="danger"
            busy={busy}
            data-testid="stop-all-confirm"
            onClick={() => {
              setBusy(true);
              void stopAllRuns().finally(() => {
                setBusy(false);
                props.onOpenChange(false);
              });
            }}
          >
            {one ? t("board.stopAllConfirmOne") : t("board.stopAllConfirm", { count: props.count })}
          </Button>
        </>
      }
    />
  );
}

/** Stop all in the board's header. It asks first. */
export function StopAllButton(props: { count: number; offline: boolean; status: BoardStatus }) {
  // Open from this button or from "Stop all" in the command palette.
  const requested = useBoardUi((s) => s.stopAllOpen);
  const setOpen = useBoardUi((s) => s.setStopAll);
  const step = stopAllStep({
    requested,
    status: props.status,
    offline: props.offline,
    count: props.count,
  });
  // The palette can ask before the list arrives. The request waits for the list. With
  // nothing running it says so, and a request that cannot go on leaves nothing behind.
  useEffect(() => {
    if (step === "none") {
      setOpen(false);
      shell().notify(t("board.stopAllNone"));
    } else if (step === "drop") {
      setOpen(false);
    }
  }, [step, setOpen]);
  const none = props.count === 0;
  return (
    <>
      <Button
        variant="secondary"
        icon={<Square className="size-3.5" strokeWidth={1.5} aria-hidden="true" />}
        disabled={none || props.offline}
        disabledReason={props.offline ? t("board.offline") : t("board.stopAllNone")}
        onClick={() => setOpen(true)}
        data-testid="stop-all"
      >
        {t("board.stopAll")}
      </Button>
      <StopAllDialog open={step === "confirm"} onOpenChange={setOpen} count={props.count} />
    </>
  );
}
