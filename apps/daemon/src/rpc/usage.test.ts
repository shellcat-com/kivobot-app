import { afterEach, describe, expect, test } from "bun:test";
import { mkdtempSync, readFileSync, rmSync, statSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { examples } from "@kivobot/contracts/examples";
import { limitsFile } from "./usage";

const dirs: string[] = [];
function tempDir(): string {
  const dir = mkdtempSync(join(tmpdir(), "kivobot-usage-"));
  dirs.push(dir);
  return dir;
}
afterEach(() => {
  for (const dir of dirs.splice(0)) rmSync(dir, { recursive: true, force: true });
});

const codex = examples.usageSummary.connections[0]?.limits;
const claude = examples.usageSummary.connections[1]?.limits;

describe("the usage limits file", () => {
  test("saves and loads each connection's limits, readable only by the user", () => {
    const dir = tempDir();
    const file = limitsFile(dir);
    expect(file.load()).toEqual({});
    if (!codex || !claude) throw new Error("examples changed");
    file.save({ codex, claude });
    expect(limitsFile(dir).load()).toEqual({ codex, claude });
    expect(statSync(join(dir, "usage-limits.json")).mode & 0o777).toBe(0o600);
    expect(readFileSync(join(dir, "usage-limits.json"), "utf8")).not.toContain("token");
  });

  test("drops an entry that does not parse", () => {
    const dir = tempDir();
    writeFileSync(
      join(dir, "usage-limits.json"),
      JSON.stringify({ codex, broken: { state: "fine" } }),
    );
    expect(Object.keys(limitsFile(dir).load())).toEqual(["codex"]);
  });
});
