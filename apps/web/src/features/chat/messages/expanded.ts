import { create } from "zustand";

// Which of your own long messages are open with "Show more" (T49). The chat draws only the
// rows near the view, so a message that scrolls away is taken off the page and drawn again
// later. Kept here by item id, a message you opened is still open when it comes back.

interface Expanded {
  open: Record<string, true>;
  toggle(itemId: string): void;
}

export const useExpanded = create<Expanded>((set) => ({
  open: {},
  toggle: (itemId) =>
    set((s) => {
      const open = { ...s.open };
      if (open[itemId]) delete open[itemId];
      else open[itemId] = true;
      return { open };
    }),
}));
