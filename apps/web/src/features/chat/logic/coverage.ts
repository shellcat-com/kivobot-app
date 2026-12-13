import { type AlwaysAllowReach, type Approval, alwaysAllowReach } from "@kivobot/contracts";

// What "Always allow" covers for a card. The reach comes from `alwaysAllowReach`, the same
// function the core's rule matcher reads, so the card says what the rule will do.

export type CoverageWords = "exactCommand" | "exactPath" | "command" | "path" | "prefix";

export interface Coverage {
  reach: AlwaysAllowReach;
  /** Which sentence in the copy describes it. */
  words: CoverageWords;
  /** The exact command, path, or text the rule is saved for. */
  detail: string;
}

/** null: no rule is saved for this card, so it has no "Always allow". */
export function coverageFor(approval: Pick<Approval, "toolKind" | "detail">): Coverage | null {
  const reach = alwaysAllowReach(approval.toolKind, approval.detail);
  if (reach === null) return null;
  const detail = approval.detail.trim();
  switch (reach) {
    case "exact":
      return { reach, words: approval.toolKind === "shell" ? "exactCommand" : "exactPath", detail };
    case "command_with_arguments":
      return { reach, words: "command", detail };
    case "path_and_inside":
      return { reach, words: "path", detail };
    case "prefix":
      return { reach, words: "prefix", detail };
  }
}
