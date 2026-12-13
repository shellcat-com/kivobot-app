import { registerItemRenderer } from "../chat/registry";
import { LimitCard } from "./LimitCard";

// Loaded by the shell's loadFeatures before the first render (T39): the card that holds a run
// when a spending limit is reached. The limits themselves are in Settings → Usage.

registerItemRenderer("limit_reached", LimitCard);
