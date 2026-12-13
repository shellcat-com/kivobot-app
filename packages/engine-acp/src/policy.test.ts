import { afterAll, describe, expect, test } from "bun:test";
import { mkdirSync, mkdtempSync, rmSync, symlinkSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { PermissionMode } from "@kivobot/contracts";
import { type RequestPaths, requestPaths } from "./map";
import { allInside, decidePermission, type PermissionCall } from "./policy";

const asCall = (found: RequestPaths) => ({ paths: found.paths, unresolvedPaths: found.unresolved });

const root = mkdtempSync(join(tmpdir(), "kivo-acp-policy-"));
const cwd = join(root, "bot");
const outside = join(root, "outside");
mkdirSync(cwd);
mkdirSync(outside);
symlinkSync(outside, join(cwd, "link"));
afterAll(() => rmSync(root, { recursive: true, force: true }));

const decide = (mode: PermissionMode, call: Partial<PermissionCall>, agentAppliesMode = false) =>
  decidePermission({
    mode,
    agentAppliesMode,
    cwd,
    call: { kind: null, title: null, paths: [], unresolvedPaths: false, ...call },
    ownToolPrefixes: ["kivobot_"],
    foreignToolPrefixes: ["github_"],
  });

describe("permission answers for other ACP agents (master plan 4.6)", () => {
  const edit = { kind: "edit", paths: [join(cwd, "a.txt")] };
  const execute = { kind: "execute", title: "ls" };
  const read = { kind: "read" };

  test("Read only rejects edit and execute kinds, the rest is a card", () => {
    expect(decide("read_only", edit)).toBe("reject");
    expect(decide("read_only", { kind: "delete" })).toBe("reject");
    expect(decide("read_only", { kind: "move" })).toBe("reject");
    expect(decide("read_only", execute)).toBe("reject");
    expect(decide("read_only", read)).toBe("card");
  });

  test("Ask first: everything is a card", () => {
    expect(decide("ask", edit)).toBe("card");
    expect(decide("ask", execute)).toBe("card");
    expect(decide("ask", read)).toBe("card");
  });

  test("Auto edit allows edits inside the bot's folder only", () => {
    expect(decide("auto_edit", edit)).toBe("allow");
    expect(decide("auto_edit", { kind: "edit", paths: ["sub/new.txt"] })).toBe("allow");
    expect(decide("auto_edit", { kind: "edit", paths: [join(outside, "x")] })).toBe("card");
    expect(decide("auto_edit", { kind: "edit", paths: [join(cwd, "../outside/x")] })).toBe("card");
    expect(decide("auto_edit", { kind: "edit", paths: [join(cwd, "link", "x")] })).toBe("card");
    expect(decide("auto_edit", { kind: "edit", paths: [] })).toBe("card");
    expect(decide("auto_edit", execute)).toBe("card");
  });

  test("Auto edit: a move with an inside path and an outside destination is a card", () => {
    const found = requestPaths([{ path: join(cwd, "a.txt") }], {
      path: join(cwd, "a.txt"),
      destination: join(outside, "a.txt"),
    });
    expect(found.paths).toEqual([join(cwd, "a.txt"), join(outside, "a.txt")]);
    expect(decide("auto_edit", { kind: "move", ...asCall(found) })).toBe("card");
    const inside = requestPaths([], { source: "a.txt", destination: join(cwd, "b.txt") });
    expect(decide("auto_edit", { kind: "move", ...asCall(inside) })).toBe("allow");
  });

  test("Auto edit: every path-like field counts, at any depth", () => {
    const outsideFile = join(outside, "x");
    for (const input of [
      { newPath: outsideFile },
      { oldPath: outsideFile },
      { source: outsideFile },
      { src: outsideFile },
      { target: outsideFile },
      { to: outsideFile },
      { file_path: join(cwd, "a"), extra: { destinationPath: outsideFile } },
      { edits: [{ filePath: outsideFile, oldString: "a", newString: "b" }] },
      { paths: [join(cwd, "a"), outsideFile] },
    ]) {
      expect(decide("auto_edit", { kind: "edit", ...asCall(requestPaths(undefined, input)) })).toBe(
        "card",
      );
    }
    // Content is not a path, even when it looks like one.
    const content = requestPaths(undefined, { filePath: join(cwd, "a"), newString: "/etc/passwd" });
    expect(content).toEqual({ paths: [join(cwd, "a")], unresolved: false });
  });

  test("Auto edit: a path that cannot be read as a local path is a card", () => {
    for (const input of [
      { path: "~/notes.txt" },
      { path: "" },
      { path: 42 },
      { destination: "https://example.com/x" },
      { patchText: "*** Update File: a.txt" },
    ]) {
      const found = requestPaths(undefined, input);
      expect(found.unresolved).toBe(true);
      expect(decide("auto_edit", { kind: "edit", ...asCall(found) })).toBe("card");
    }
    const url = requestPaths(undefined, { uri: `file://${join(cwd, "a.txt")}` });
    expect(url).toEqual({ paths: [join(cwd, "a.txt")], unresolved: false });
    expect(requestPaths([{ path: 7 }]).unresolved).toBe(true);
  });

  test("Full auto allows everything", () => {
    expect(decide("full_auto", edit)).toBe("allow");
    expect(decide("full_auto", execute)).toBe("allow");
    expect(decide("full_auto", read)).toBe("allow");
  });

  test("KivoBot's tools are allowed and foreign MCP tools refused, in every mode", () => {
    for (const mode of ["read_only", "ask", "auto_edit", "full_auto"] as const) {
      expect(decide(mode, { kind: "other", title: "kivobot_team_ask" })).toBe("allow");
      expect(decide(mode, { kind: "other", title: "github_create_issue" })).toBe("reject");
    }
  });

  test("an agent that applies the mode itself (OpenCode): what it asks is a card", () => {
    expect(decide("full_auto", execute, true)).toBe("card");
    expect(decide("read_only", edit, true)).toBe("card");
    expect(decide("ask", { kind: "other", title: "kivobot_x" }, true)).toBe("allow");
  });

  test("allInside", () => {
    expect(allInside([cwd], cwd)).toBe(true);
    expect(allInside([join(cwd, "a"), join(root, "b")], cwd)).toBe(false);
  });
});
