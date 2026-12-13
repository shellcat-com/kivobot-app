import { registerItemRenderer } from "../chat/registry";
import { PageCard } from "./PageCard";

// Loaded by the shell's loadFeatures before the first render (T50): the `page` card that a
// bot's `page_share` puts in the chat, in a bot's own chat and in a group alike.

registerItemRenderer("page", PageCard);
