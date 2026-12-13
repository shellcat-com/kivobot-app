import { describe, expect, test } from "bun:test";
import { t } from "../../copy/en";
import { fingerprintLines, onPhoneListener, spacedCode } from "./api";
import { guessName, problemText } from "./PairPage";
import { alertAction, alertText } from "./PhoneAlerts";
import { pausedCopy } from "./PhonePane";

describe("phone page helpers", () => {
  test("only the HTTPS page is the phone listener", () => {
    expect(onPhoneListener({ protocol: "https:" })).toBe(true);
    expect(onPhoneListener({ protocol: "http:" })).toBe(false);
  });

  test("a first name for the phone", () => {
    expect(guessName("Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X)")).toBe("iPhone");
    expect(guessName("Mozilla/5.0 (iPad; CPU OS 18_0 like Mac OS X)")).toBe("iPad");
    expect(guessName("Mozilla/5.0 (Linux; Android 15; Pixel 9)")).toBe("Android phone");
    expect(guessName("curl/8")).toBe("Phone");
  });

  test("the fingerprint in four lines of eight pairs", () => {
    const fp = Array.from({ length: 32 }, (_, i) =>
      i.toString(16).padStart(2, "0").toUpperCase(),
    ).join(":");
    const lines = fingerprintLines(fp);
    expect(lines).toHaveLength(4);
    expect(lines[0]).toBe("00 01 02 03 04 05 06 07");
    expect(lines.join(" ").replaceAll(" ", ":")).toBe(fp);
  });

  test("the code in two groups", () => {
    expect(spacedCode("12345678")).toBe("1234 5678");
    expect(spacedCode("123")).toBe("123");
  });

  test("each refusal says what to do", () => {
    // One line for a wrong code and for one that ended: the Mac does not say which.
    expect(problemText({ ok: false, problem: "wrong" })).toBe(
      "That code is not right, or it has ended. Check it on your Mac, or show a new one.",
    );
    expect(problemText({ ok: false, problem: "full" })).toContain("Revoke one");
    expect(problemText({ ok: false, problem: "network" })).toContain("same Wi-Fi");
    expect(
      problemText({ ok: false, problem: "locked", lockedUntil: "2026-11-24T10:00:00Z" }),
    ).toMatch(/^Too many wrong codes from this phone\. Try again after .+\.$/);
  });

  test("the fingerprint is to be checked in the browser, not on the page", () => {
    expect(t("phone.page.fingerprintHelp")).toContain("These numbers prove nothing here");
    expect(t("phone.page.fingerprintHelp")).toContain("certificate details in this browser");
    expect(t("phone.pair.step2")).toContain("certificate details in the phone's browser");
    expect(t("phone.access.fingerprintHelp")).toContain("certificate details");
  });

  test("an alert says what happened and how to undo it", () => {
    const paired = {
      id: "a",
      kind: "paired",
      name: "Alex's iPhone",
      deviceId: "d",
      at: "2026-11-24T10:00:00Z",
    } as const;
    expect(alertText(paired)).toBe("A phone was paired: Alex's iPhone.");
    expect(alertAction(paired)).toBe("Revoke");
    const on = { ...paired, kind: "turned_on", name: null, deviceId: null } as const;
    expect(alertAction(on)).toBe("Turn off");
    expect(alertText(on)).toBe("Phone access was turned on.");
  });

  test("the paused row says why: not allowed here, not identified, or no router", () => {
    expect(pausedCopy(null)).toEqual({
      title: "Phone access is paused on this network.",
      help: "You turned it on for another network. Allow it only on a network you trust.",
      action: "Allow on this network",
    });
    expect(pausedCopy("unidentified")).toMatchObject({
      title: "Couldn't identify this network. Try again.",
      action: "Try again",
    });
    // With no router there is nothing to try again.
    expect(pausedCopy("no_router")).toMatchObject({
      title: "This network has no router to know it by.",
      action: null,
    });
  });

  test("the wait before a code says how long", () => {
    expect(t("phone.pair.waitHelp", { seconds: "7" })).toBe(
      "Phone access was just turned on. You can show a code in 7 s.",
    );
  });
});
