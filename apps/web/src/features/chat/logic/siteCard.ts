import type { Approval } from "@kivobot/contracts";

// A browser card that asks to let a bot visit a site (M2, T42). Allowing it lets the bot use
// that site from then on, so its buttons read "Allow" and "Don't allow", not "Allow once".
// The contract has no field for this, so the card is known by what the screen rules send:
// kind "browser", no Always allow, and the title "Allow <site> for this bot"
// (`siteCard` in packages/core/src/screen/policy.ts).

const SITE_TITLE = /^Allow \S+ for this bot$/;

export function isSiteCard(
  approval: Pick<Approval, "toolKind" | "canAlwaysAllow" | "title">,
): boolean {
  return (
    approval.toolKind === "browser" && !approval.canAlwaysAllow && SITE_TITLE.test(approval.title)
  );
}
