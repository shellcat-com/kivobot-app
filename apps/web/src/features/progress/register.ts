import { registerItemRenderer } from "../chat/registry";
import { ProgressRow } from "./ProgressRow";

// Loaded by the shell's loadFeatures before the first render (M2, T52): the progress line a
// bot's `progress_update` tool writes, one per run, updated in place.

registerItemRenderer("progress", ProgressRow);
