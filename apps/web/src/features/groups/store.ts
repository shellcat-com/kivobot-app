import { create } from "zustand";

// Which group dialog is open (M2, T41). View state only.

export type GroupDialog =
  | { kind: "create" }
  | { kind: "edit"; groupId: string }
  | { kind: "delete"; groupId: string }
  | { kind: "handoff"; groupId: string };

export const useGroupUi = create<{ dialog: GroupDialog | null }>()(() => ({ dialog: null }));

export function openGroupDialog(dialog: GroupDialog): void {
  useGroupUi.setState({ dialog });
}

export function closeGroupDialog(): void {
  useGroupUi.setState({ dialog: null });
}
