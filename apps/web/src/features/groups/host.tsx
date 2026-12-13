import { createRoot, type Root } from "react-dom/client";
import { GroupActionDialogs } from "./GroupActionDialogs";
import { GroupDialogs } from "./GroupDialog";

// The group dialogs (T41): New group, Edit group, Delete group, and Hand off. The shell has
// no slot for a free-standing dialog, so they get a React root of their own, as the menus'
// overlays do. They read the same stores as the main root.

function Host() {
  return (
    <>
      <GroupDialogs />
      <GroupActionDialogs />
    </>
  );
}

let root: Root | null = null;

/** Makes the root once. Called when the feature loads in the browser. */
export function mountGroupsHost(): void {
  if (root || typeof document === "undefined") return;
  const element = document.createElement("div");
  element.dataset.kivobotHost = "groups";
  document.body.appendChild(element);
  root = createRoot(element);
  root.render(<Host />);
}
