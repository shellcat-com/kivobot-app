import { create } from "zustand";

// A provider another feature wants shown in the Providers pane, such as the one a helper
// could not use ("Connect provider"). The pane selects it when it opens, then clears it.

const useWanted = create<{ id: string | null }>()(() => ({ id: null }));

/** Asks the Providers pane to select this provider the next time it shows. */
export function selectProvider(connectionId: string | null): void {
  useWanted.setState({ id: connectionId });
}

export function useWantedProvider(): string | null {
  return useWanted((s) => s.id);
}

export function clearWantedProvider(): void {
  useWanted.setState({ id: null });
}
