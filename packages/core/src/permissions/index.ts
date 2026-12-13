// @kivobot/core/permissions: permission rules and the Full auto guard (master plan 4.6).
// The mode table itself is packages/engine-kit/src/modes.ts.

export {
  assertModeAllowed,
  type Flags,
  helperMode,
  MODE_ORDER,
  modeRank,
  NO_FLAGS,
  stricterMode,
} from "./guard";
export { decideByRules, prefixFor, resolvePath, ruleMatches, SHELL_WRAPPERS } from "./rules";
