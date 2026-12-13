import type { BillingKind } from "@kivobot/contracts";
import { create } from "zustand";

// "Ask once" (T33): the model that answers the bot's next message instead of the bot. The
// picker sets it; the message box sends the next message there and then clears it.

export interface OnceTarget {
  connectionId: string;
  /** null: the provider's default model. */
  model: string | null;
  effort: string | null;
  /** The provider and model, as the chip shows them. */
  label: string;
  /** How the model is paid for. `api_key` asks before the message goes (4.20). */
  billing: BillingKind;
}

/** A key for the target, so a retried send to another target gets a new client id. */
export function onceKey(target: OnceTarget | null | undefined): string | null {
  return target ? `${target.connectionId}/${target.model ?? ""}/${target.effort ?? ""}` : null;
}

interface OnceState {
  targets: Record<string, OnceTarget>;
  set(botId: string, target: OnceTarget): void;
  clear(botId: string): void;
}

export const useOnceStore = create<OnceState>()((set) => ({
  targets: {},
  set: (botId, target) => set((s) => ({ targets: { ...s.targets, [botId]: target } })),
  clear: (botId) =>
    set((s) => {
      const { [botId]: _gone, ...rest } = s.targets;
      return { targets: rest };
    }),
}));

/** The `once` option of `chat.send` for a target. */
export function onceParams(
  target: OnceTarget,
  costAllowed = false,
): {
  connectionId: string;
  model?: string;
  effort?: string;
  costAllowed?: boolean;
} {
  return {
    connectionId: target.connectionId,
    ...(target.model ? { model: target.model } : {}),
    ...(target.effort ? { effort: target.effort } : {}),
    ...(costAllowed ? { costAllowed: true } : {}),
  };
}
