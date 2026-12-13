// The engine versions run on this Mac at build time (master plan 4.11 and 13). Another
// version shows `untested_version`: a notice, not a block.

import { PRESETS } from "@kivobot/engine-acp";

/** Tested versions by catalog id. An empty list means nobody has run that engine yet. */
export const testedVersions: Readonly<Record<string, readonly string[]>> = {
  claude: ["2.1.328"],
  codex: ["0.170.0"],
  opencode: PRESETS.opencode.testedVersions,
  cursor: PRESETS.cursor.testedVersions,
  grok: PRESETS.grok.testedVersions,
  gemini: PRESETS.gemini.testedVersions,
  goose: PRESETS.goose.testedVersions,
  qwen: PRESETS.qwen.testedVersions,
  kimi: PRESETS.kimi.testedVersions,
  copilot: PRESETS.copilot.testedVersions,
  kiro: PRESETS.kiro.testedVersions,
  antigravity: PRESETS.antigravity.testedVersions,
  hermes: PRESETS.hermes.testedVersions,
  custom: PRESETS.custom.testedVersions,
};

/**
 * The part of a version that must match a tested one. From 1.0 that is the major number.
 * Below 1.0 a minor release may break things (semver), so it is `0.<minor>`.
 */
export function compatKey(version: string): string | null {
  const match = /^(\d+)\.(\d+)/.exec(version.trim());
  if (!match) return null;
  const [, major, minor] = match;
  return major === "0" ? `0.${minor}` : (major as string);
}

/**
 * True when `version` is in the same line as a tested version of engine `id`. False for an
 * engine without tested versions, and for an unknown version. Engines outside the catalog
 * (the mocks) count as tested.
 */
export function isTestedVersion(
  id: string,
  version: string | null,
  table: Readonly<Record<string, readonly string[]>> = testedVersions,
): boolean {
  const tested = table[id];
  if (tested === undefined) return true;
  if (tested.length === 0 || version === null) return false;
  const key = compatKey(version);
  return key !== null && tested.some((v) => compatKey(v) === key);
}
