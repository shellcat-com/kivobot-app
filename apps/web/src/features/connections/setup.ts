import { create } from "zustand";
import { shell } from "../shell/store";

// Which Providers dialog another feature asked for (T40): the free model setup, or Add
// provider on its custom agent form. The Providers pane opens it, then clears it.

type Wanted = "freeModel" | "addCustom" | null;

const useWantedDialog = create<{ dialog: Wanted }>()(() => ({ dialog: null }));

/** Opens Settings → Providers with the free model setup on top. */
export function openFreeModelSetup(): void {
  useWantedDialog.setState({ dialog: "freeModel" });
  shell().openSettings("providers");
}

/** Opens Settings → Providers with Add provider on its custom agent form. */
export function openAddCustomAgent(): void {
  useWantedDialog.setState({ dialog: "addCustom" });
  shell().openSettings("providers");
}

export function useWantedDialogName(): Wanted {
  return useWantedDialog((s) => s.dialog);
}

export function clearWantedDialog(): void {
  useWantedDialog.setState({ dialog: null });
}
