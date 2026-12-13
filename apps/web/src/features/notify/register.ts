import { watchStore } from "./watch";

// Loaded by the shell's loadFeatures before the first render: notifications for a finished
// run, a failed run, and a bot that needs the user, and the count in the tab title.

if (typeof window !== "undefined") watchStore();
