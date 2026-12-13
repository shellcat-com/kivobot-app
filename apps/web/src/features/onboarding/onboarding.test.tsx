import { describe, expect, test } from "bun:test";
import type { Connection, ModelInfo } from "@kivobot/contracts";
import { examples } from "@kivobot/contracts/examples";
import { renderToStaticMarkup } from "react-dom/server";
import { DEFAULT_FREE_MODEL, fixtureConnections } from "../../fixtures/connections";
import { FirstRun } from "./FirstRun";
import { PRIMARY_BOT, primaryModelFor } from "./model";

const opencode = fixtureConnections("default").find((c) => c.id === "opencode") as Connection;
const m = (id: string, over: Partial<ModelInfo> = {}): ModelInfo => ({
  ...examples.modelInfo,
  id,
  isDefault: false,
  tags: ["free"],
  hidden: false,
  ...over,
});

describe("first run (J1)", () => {
  test("OpenCode starts on the default free model when it is listed", () => {
    expect(primaryModelFor(opencode, [m("opencode/other-free"), m(DEFAULT_FREE_MODEL)])).toBe(
      DEFAULT_FREE_MODEL,
    );
  });
  test("else on another free model, else the default id", () => {
    expect(primaryModelFor(opencode, [m("paid", { tags: ["paid"] }), m("opencode/x-free")])).toBe(
      "opencode/x-free",
    );
    expect(primaryModelFor(opencode, [])).toBe(DEFAULT_FREE_MODEL);
  });
  test("other providers use their own default model", () => {
    expect(primaryModelFor(examples.connection, [m("a")])).toBeNull();
  });
  test("the primary bot is Kivo", () => {
    expect(PRIMARY_BOT.name).toBe("Kivo");
  });
  test("it opens on the welcome step", () => {
    const out = renderToStaticMarkup(<FirstRun onDone={() => {}} />);
    expect(out).toContain("Welcome to KivoBot");
    expect(out).toContain("Step 1 of 4");
    expect(out).toContain("Get started");
  });
});
