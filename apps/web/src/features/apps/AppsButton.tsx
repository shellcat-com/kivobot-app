import { Button, IconButton } from "@kivobot/ui";
import { Blocks, TriangleAlert } from "lucide-react";
import { t } from "../../copy/en";
import { AppsDialog } from "./AppsDialog";
import { isBroken } from "./catalog";
import { openApps, useDialogHost } from "./ui";
import { useApps } from "./useApps";

/**
 * The Apps button: in the sidebar footer, and in the bottom bar below 840 px (master plan
 * 8.9, 8.11). A warning mark shows while an app needs a new sign-in.
 */
export function AppsButton(props: { variant: "sidebar" | "bottomBar" | "rail" }) {
  const host = useDialogHost();
  const { apps } = useApps();
  const broken = apps.some(isBroken);
  const label = broken ? t("apps.buttonNeedsYou") : t("apps.button");
  const mark = broken ? (
    <TriangleAlert className="size-3.5 text-warning" strokeWidth={1.5} aria-hidden="true" />
  ) : null;

  return (
    <>
      {props.variant === "rail" ? (
        // The slim roster rail (T32): the icon alone, its name in the tooltip.
        <span className="relative inline-flex">
          <IconButton
            label={label}
            onClick={() => openApps()}
            data-testid="open-apps"
            className="size-9 rounded-full! text-muted"
          >
            <Blocks className="size-4" strokeWidth={1.5} aria-hidden="true" />
          </IconButton>
          {broken ? (
            <span className="pointer-events-none absolute -top-0.5 -right-0.5">{mark}</span>
          ) : null}
        </span>
      ) : props.variant === "sidebar" ? (
        <Button
          variant="text"
          aria-label={label}
          icon={<Blocks className="size-4" strokeWidth={1.5} aria-hidden="true" />}
          onClick={() => openApps()}
          data-testid="open-apps"
        >
          {t("apps.button")}
          {mark}
        </Button>
      ) : (
        <button
          type="button"
          aria-label={label}
          onClick={() => openApps()}
          className="relative flex size-full flex-col items-center justify-center gap-0.5"
          data-testid="open-apps"
        >
          <Blocks className="size-5" strokeWidth={1.5} aria-hidden="true" />
          <span className="flex items-center gap-1">
            {t("apps.button")}
            {mark}
          </span>
        </button>
      )}
      {host ? <AppsDialog /> : null}
    </>
  );
}
