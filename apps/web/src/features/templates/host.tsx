import { createRoot, type Root } from "react-dom/client";
import { create } from "zustand";
import { shell } from "../shell/store";
import { TemplateGallery } from "./TemplateGallery";

// The command palette opens the gallery from anywhere, with no create-bot dialog behind it.
// The shell has no slot for a free-standing dialog, so the gallery gets a small React root of
// its own, made the first time it is asked for. It reads the same stores as the main root.

const useHost = create<{ open: boolean }>()(() => ({ open: false }));
let root: Root | null = null;

function Host() {
  const open = useHost((s) => s.open);
  return (
    <TemplateGallery
      open={open}
      onOpenChange={(next) => useHost.setState({ open: next })}
      onCreated={(botId) => {
        useHost.setState({ open: false });
        shell().openBot(botId);
      }}
    />
  );
}

/** Opens the gallery as its own dialog (the palette command "Start from a template"). */
export function openTemplateGallery(): void {
  if (!root && typeof document !== "undefined") {
    const element = document.createElement("div");
    element.dataset.kivobotHost = "templates";
    document.body.appendChild(element);
    root = createRoot(element);
    root.render(<Host />);
  }
  useHost.setState({ open: true });
}

/** For tests. */
export function templateGalleryOpen(): boolean {
  return useHost.getState().open;
}
