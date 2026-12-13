import { afterEach, describe, expect, test } from "bun:test";
import { existsSync, mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fakeSnapshotPortsFromEnv } from "./fake-snapshot";
import { AttachmentFiles } from "./files";
import { Snapshotter } from "./snapshot";
import { sniffImage } from "./sniff";

const dirs: string[] = [];
afterEach(() => {
  for (const dir of dirs.splice(0)) rmSync(dir, { recursive: true, force: true });
});

describe("the dev-only fake screencapture", () => {
  test("is off unless KIVOBOT_FAKE_SNAPSHOT names known outcomes", () => {
    expect(fakeSnapshotPortsFromEnv({})).toBeNull();
    expect(fakeSnapshotPortsFromEnv({ KIVOBOT_FAKE_SNAPSHOT: "nonsense" })).toBeNull();
  });

  test("plays the outcomes in order, repeats the last, and draws a real PNG", async () => {
    const dir = mkdtempSync(join(tmpdir(), "kivo-fake-snap-"));
    dirs.push(dir);
    const ports = fakeSnapshotPortsFromEnv({
      KIVOBOT_FAKE_SNAPSHOT: "needs_permission,cancelled,captured",
    });
    if (!ports) throw new Error("expected fake ports");
    const snaps = new Snapshotter(new AttachmentFiles(dir), ports);
    const bot = "01KB0T0000000000000000KIVO";
    expect((await snaps.capture(bot)).outcome).toBe("needs_permission");
    expect((await snaps.capture(bot)).outcome).toBe("cancelled");
    const first = await snaps.capture(bot);
    const again = await snaps.capture(bot);
    expect([first.outcome, again.outcome]).toEqual(["captured", "captured"]);
    const file = join(dir, first.attachment?.path ?? "missing");
    expect(existsSync(file)).toBe(true);
    expect(sniffImage(readFileSync(file).subarray(0, 16))).toBe("image/png");
  });
});
