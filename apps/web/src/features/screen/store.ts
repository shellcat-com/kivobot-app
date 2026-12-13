import type { LiveEvent, ScreenStatus } from "@kivobot/contracts";
import { create } from "zustand";

// The Screen tab's state (M2, T42): each bot's browser status and its latest frame. The
// daemon sends `screen.updated` on every change and `screen.frame` about 5 times a second
// while a page watches. register.ts feeds the live events in.

export interface ScreenFrame {
  /** A data: URL of the JPEG. */
  src: string;
  width: number;
  height: number;
}

interface ScreenStore {
  statuses: Record<string, ScreenStatus>;
  frames: Record<string, ScreenFrame>;
  setStatus(status: ScreenStatus): void;
}

export const useScreenStore = create<ScreenStore>()((set) => ({
  statuses: {},
  frames: {},
  setStatus: (status) =>
    set((s) => {
      const frames = { ...s.frames };
      // A closed browser has no page: its old frame must not show as if it were live.
      if (status.state !== "open") delete frames[status.botId];
      return { statuses: { ...s.statuses, [status.botId]: status }, frames };
    }),
}));

/** Applies one live event. Others are ignored. */
export function applyScreenLive(event: LiveEvent): void {
  if (event.type === "screen.updated") {
    useScreenStore.getState().setStatus(event.status);
  } else if (event.type === "screen.frame") {
    const frame: ScreenFrame = {
      src: `data:image/jpeg;base64,${event.data}`,
      width: event.width,
      height: event.height,
    };
    useScreenStore.setState((s) => ({ frames: { ...s.frames, [event.botId]: frame } }));
  }
}
