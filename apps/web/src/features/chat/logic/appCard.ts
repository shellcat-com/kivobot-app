import type { Approval } from "@kivobot/contracts";

// A card from an app's tool. Its "Always" choice sets the tool's level in Apps, which every
// bot that may use the app shares, so the card names the app and says so (master plan 4.17).
// The core writes the detail as `App "<id>", tool "<name>"` and the title as
// `<App name>: <tool title> (...)` (packages/core/src/app-policy/labels.ts).

const DETAIL = /^App "(?:[^"\\]|\\.)+", tool "(?:[^"\\]|\\.)+"$/;

/** The app's name when this is an app's card, else null. */
export function appCardName(approval: Pick<Approval, "toolKind" | "detail" | "title">) {
  if (approval.toolKind !== "mcp" || !DETAIL.test(approval.detail.trim())) return null;
  const at = approval.title.indexOf(": ");
  return at > 0 ? approval.title.slice(0, at) : null;
}
