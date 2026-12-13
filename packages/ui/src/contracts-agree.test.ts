// The UI package names a few types itself, so it can be built without the contracts.
// This test fails to compile if those names drift from packages/contracts.
import { expect, test } from "bun:test";
import * as contracts from "@kivobot/contracts";
import type { AvatarColor, AvatarShape, BotState } from "./avatar/types.ts";
import type { Appearance } from "./themes/appearance.ts";
import { DEFAULT_APPEARANCE, SIZE_RANGES } from "./themes/appearance.ts";

type Same<A, B> = [A] extends [B] ? ([B] extends [A] ? true : false) : false;
const sameShape: Same<AvatarShape, contracts.AvatarShape> = true;
const sameColor: Same<AvatarColor, contracts.AvatarColor> = true;
const sameState: Same<BotState, contracts.BotState> = true;
const sameAppearance: Same<Appearance, contracts.Appearance> = true;

test("ui and contracts agree on shared names and defaults", () => {
  expect([sameShape, sameColor, sameState, sameAppearance]).toEqual([true, true, true, true]);
  expect(DEFAULT_APPEARANCE).toEqual(contracts.DEFAULT_APPEARANCE);
});

test("applyAppearance accepts every size the settings schema accepts", () => {
  for (const key of ["interfaceSize", "promptSize", "codeSize"] as const) {
    const { min, max } = contracts.APPEARANCE_LIMITS[key];
    expect([...SIZE_RANGES[key]]).toEqual([min, max]);
  }
});
