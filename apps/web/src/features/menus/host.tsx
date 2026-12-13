import { createRoot, type Root } from "react-dom/client";
import { HandOffDialogHost } from "../handoff/HandOffDialog";
import { AvatarDialog, RenameDialog } from "./BotDialogs";
import { MenuSheet } from "./MenuSheet";
import { CustomSnoozeHost } from "./SnoozePicker";
import { UndoNotice } from "./UndoNotice";

// The menu's overlays: the bottom sheet, Rename, Change avatar, the custom snooze picker, the
// hand-off dialog, and the Undo notice. The shell has no slot for a free-standing dialog, so
// they get a React root of their own, as the template gallery does (features/templates).
// They read the same stores as the main root.

function Host() {
  return (
    <>
      <MenuSheet />
      <RenameDialog />
      <AvatarDialog />
      <CustomSnoozeHost />
      <HandOffDialogHost />
      <UndoNotice />
    </>
  );
}

let root: Root | null = null;

/** Makes the root once. Called when the feature loads in the browser. */
export function mountMenusHost(): void {
  if (root || typeof document === "undefined") return;
  const element = document.createElement("div");
  element.dataset.kivobotHost = "menus";
  document.body.appendChild(element);
  root = createRoot(element);
  root.render(<Host />);
}
