import { describe, expect, test } from "bun:test";
import { expectedParent, parentGone, watchParent } from "./parent-watch";

describe("expectedParent", () => {
  test("off unless the app asked for it", () => {
    expect(expectedParent({}, 500)).toBeNull();
    expect(expectedParent({ KIVOBOT_PARENT_PID: "500" }, 500)).toBeNull();
  });

  test("the pid the app passed wins over the parent at start", () => {
    const env = { KIVOBOT_EXIT_WITH_PARENT: "1", KIVOBOT_PARENT_PID: "500" };
    // The app died during start-up: the daemon already has another parent.
    expect(expectedParent(env, 1)).toBe(500);
    expect(expectedParent({ KIVOBOT_EXIT_WITH_PARENT: "1" }, 600)).toBe(600);
    expect(expectedParent({ KIVOBOT_EXIT_WITH_PARENT: "1", KIVOBOT_PARENT_PID: "x" }, 600)).toBe(
      600,
    );
  });
});

describe("parentGone", () => {
  test("gone when the parent differs or the system adopted the daemon", () => {
    expect(parentGone(500, 500)).toBe(false);
    expect(parentGone(500, 1)).toBe(true);
    expect(parentGone(500, 777)).toBe(true);
    // A parent read as 1 at start (the app was already gone) is gone, not expected.
    expect(parentGone(1, 1)).toBe(true);
  });
});

describe("watchParent", () => {
  test("calls back once when the parent changes, and not before", async () => {
    let ppid = 4242;
    let gone = 0;
    const stop = watchParent(4242, () => gone++, { everyMs: 5, ppid: () => ppid });
    await Bun.sleep(30);
    expect(gone).toBe(0);
    ppid = 1;
    await Bun.sleep(30);
    expect(gone).toBe(1);
    await Bun.sleep(30);
    expect(gone).toBe(1);
    stop();
  });

  test("stopping the watch means no call", async () => {
    let ppid = 4242;
    let gone = 0;
    const stop = watchParent(4242, () => gone++, { everyMs: 5, ppid: () => ppid });
    stop();
    ppid = 1;
    await Bun.sleep(30);
    expect(gone).toBe(0);
  });
});
