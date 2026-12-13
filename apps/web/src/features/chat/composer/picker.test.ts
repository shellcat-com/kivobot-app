import { describe, expect, test } from "bun:test";
import type { Connection, ModelInfo } from "@kivobot/contracts";
import { examples } from "@kivobot/contracts/examples";
import {
  billingFor,
  currentEffort,
  effortOptions,
  favoriteRows,
  flatRows,
  isCurrent,
  modelSections,
  railEntries,
  rowTags,
  savedModel,
} from "./picker";

// T33: the model picker's lists.

function conn(id: string, extra: Partial<Connection> = {}): Connection {
  return { ...examples.connection, id, label: id, ...extra };
}

function model(id: string, extra: Partial<ModelInfo> = {}): ModelInfo {
  return {
    id,
    label: id.toUpperCase(),
    efforts: [],
    defaultEffort: null,
    isDefault: false,
    tags: [],
    note: null,
    favorite: false,
    hidden: false,
    ...extra,
  };
}

const ready = (c: Connection) => c.state === "connected";
const byLabel = (a: Connection, b: Connection) => a.label.localeCompare(b.label);
const bot = { connectionId: "b", model: null, effort: null };

describe("the rail", () => {
  test("lists every provider, the bot's own first, and greys out the ones not ready", () => {
    const rail = railEntries(
      bot,
      [conn("a"), conn("c", { state: "not_installed" }), conn("b")],
      ready,
      byLabel,
    );
    expect(rail.map((r) => [r.connection.id, r.own, r.ready])).toEqual([
      ["b", true, true],
      ["a", false, true],
      ["c", false, false],
    ]);
  });
});

describe("the middle column", () => {
  const rail = railEntries(
    bot,
    [conn("a"), conn("b"), conn("c", { state: "not_installed" })],
    ready,
    byLabel,
  );
  const models = {
    a: [model("a1", { favorite: true }), model("a2"), model("a3", { hidden: true })],
    b: [model("b1", { isDefault: true }), model("b2", { favorite: true })],
    c: [model("c1", { favorite: true })],
  };

  test("favourites of every ready provider come first, in rail order, numbered", () => {
    const sections = modelSections({ rail, models, chosen: "b", query: "" });
    expect(sections.map((s) => s.kind)).toEqual(["favorites", "models"]);
    expect(sections[0]?.rows.map((r) => [r.model?.id, r.shortcut])).toEqual([
      ["b2", 1],
      ["a1", 2],
    ]);
    expect(sections[1]?.rows.map((r) => r.model?.id)).toEqual(["b1", "b2"]);
  });

  test("only nine favourites get a shortcut", () => {
    const many = { a: Array.from({ length: 11 }, (_, i) => model(`m${i}`, { favorite: true })) };
    const rows = favoriteRows(rail, many);
    expect(rows.map((r) => r.shortcut)).toEqual([1, 2, 3, 4, 5, 6, 7, 8, 9, null, null]);
  });

  test("search looks through every ready provider and skips hidden models", () => {
    const sections = modelSections({ rail, models, chosen: "b", query: " A " });
    expect(sections.map((s) => s.connectionId)).toEqual(["a"]);
    expect(flatRows(sections).map((r) => r.model?.id)).toEqual(["a1", "a2"]);
    expect(modelSections({ rail, models, chosen: "b", query: "zzz" })).toEqual([]);
  });

  test("a provider with no model list has one row for its default model", () => {
    const sections = modelSections({ rail, models: { a: [] }, chosen: "a", query: "" });
    expect(sections[0]?.rows).toEqual([
      { key: "m:a:", connectionId: "a", model: null, shortcut: null },
    ]);
  });
});

describe("the current model and effort", () => {
  const deep = model("deep", { efforts: ["low", "medium", "high"], defaultEffort: "medium" });
  const quick = model("quick", { isDefault: true });

  test("a bot with no model set uses the row marked Default", () => {
    expect(isCurrent(bot, "b", quick)).toBe(true);
    expect(isCurrent(bot, "a", quick)).toBe(false);
    expect(isCurrent({ ...bot, model: "deep" }, "b", deep)).toBe(true);
    expect(isCurrent({ ...bot, model: "deep" }, "b", quick)).toBe(false);
    expect(savedModel(quick)).toBeNull();
    expect(savedModel(deep)).toBe("deep");
  });

  test("the default effort is marked and saves as null", () => {
    expect(effortOptions(deep)).toEqual([
      { value: "low", effort: "low", isDefault: false },
      { value: null, effort: "medium", isDefault: true },
      { value: "high", effort: "high", isDefault: false },
    ]);
    expect(effortOptions(model("x", { efforts: ["low"] }))[0]).toEqual({
      value: null,
      effort: null,
      isDefault: true,
    });
    expect(effortOptions(quick)).toEqual([]);
  });

  test("the bot's effort is checked only on its own model", () => {
    const on = { connectionId: "b", model: "deep", effort: "high" };
    expect(currentEffort(on, "b", deep)).toBe("high");
    expect(currentEffort({ ...on, effort: "medium" }, "b", deep)).toBeNull();
    expect(currentEffort(on, "a", deep)).toBeNull();
  });
});

describe("billing", () => {
  test("is said once: Plan and Paid never show on a row", () => {
    const plan = conn("a", { billing: "plan" });
    expect(rowTags(plan, model("x", { tags: ["plan", "experimental"] }))).toEqual(["experimental"]);
    expect(billingFor(plan, model("x"))).toBe("plan");
  });

  test("a free model on a paid provider keeps its Free tag and its own billing line", () => {
    const paid = conn("o", { billing: "api_key" });
    const free = model("f", { tags: ["free"] });
    expect(rowTags(paid, free)).toEqual(["free"]);
    expect(billingFor(paid, free)).toBe("free");
    expect(rowTags(conn("z", { billing: "free" }), free)).toEqual([]);
  });
});

describe("Ask once and client ids (review item 7)", () => {
  test("a retry to the same place reuses the id; a changed target gets a new one", async () => {
    const { clientIdFor } = await import("../../../hooks/send");
    const { onceKey } = await import("./once");
    let n = 0;
    const make = () => `id-${++n}`;
    const target = {
      connectionId: "b",
      model: "deep",
      effort: null,
      label: "Deep",
      billing: "local" as const,
    };
    const key = onceKey(target);
    const first = clientIdFor(null, "hi", make, key);
    const pending = { text: "hi", clientId: first, target: key };
    expect(clientIdFor(pending, "hi", make, key)).toBe(first);
    expect(clientIdFor(pending, "hi", make, onceKey({ ...target, model: "quick" }))).toBe("id-2");
    expect(clientIdFor(pending, "hi", make, null)).toBe("id-3");
    expect(clientIdFor({ text: "hi", clientId: "x" }, "hi", make)).toBe("x");
  });
});
