import type { LiveEvent } from "@kivobot/contracts";

// Live events that no store field holds, such as sign-in terminal bytes, go to listeners.

type Listener = (event: LiveEvent) => void;
const listeners = new Set<Listener>();

export function onLive(listener: Listener): () => void {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

export function emitLive(event: LiveEvent): void {
  for (const listener of listeners) listener(event);
}
