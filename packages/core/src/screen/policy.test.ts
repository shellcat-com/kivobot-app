import { describe, expect, test } from "bun:test";
import {
  type ApprovedSite,
  approves,
  decideVisit,
  hostKey,
  passwordCard,
  requestAllowed,
  siteCard,
  siteOf,
  sitesForConnection,
} from "./policy";

const u = (s: string) => new URL(s);
const pub = (site: string): ApprovedSite => ({ site, local: false });
const loc = (site: string): ApprovedSite => ({ site, local: true });

describe("sites", () => {
  test("a site is the host without www, with a port that is not the default", () => {
    expect(siteOf(u("https://www.Example.com/a?b"))).toBe("example.com");
    expect(siteOf(u("https://mail.example.com/"))).toBe("mail.example.com");
    expect(siteOf(u("http://127.0.0.1:8080/x"))).toBe("127.0.0.1:8080");
    expect(siteOf(u("https://example.com:443/"))).toBe("example.com");
  });

  test("IPv6 hosts have one short form, so the proxy and the page agree", () => {
    expect(siteOf(u("http://[::1]:8080/"))).toBe("[::1]:8080");
    expect(siteOf(u("http://[0:0:0:0:0:0:0:1]:8080/"))).toBe("[::1]:8080");
    expect(hostKey("0:0:0:0:0:0:0:1")).toBe("[::1]");
    expect(hostKey("FE80::1")).toBe("[fe80::1]");
    expect(sitesForConnection("0:0:0:0:0:0:0:1", 8080)).toEqual(["[::1]:8080"]);
    expect(sitesForConnection("www.Example.com", 443)).toEqual(["example.com:443", "example.com"]);
  });

  test("a site allowed as public does not cover it once it resolves local", () => {
    expect(approves([pub("a.test")], "a.test", "public")).toBe(true);
    expect(approves([pub("a.test")], "a.test", "private")).toBe(false);
    expect(approves([loc("a.test")], "a.test", "loopback")).toBe(true);
    expect(approves([loc("a.test")], "a.test", "public")).toBe(true);
    expect(approves([loc("a.test")], "a.test", "forbidden")).toBe(false);
  });
});

describe("decideVisit", () => {
  test("a known site goes, a new one asks, a local one asks with the local flag", () => {
    expect(decideVisit(u("https://example.com/a"), "public", [pub("example.com")]).kind).toBe(
      "allow",
    );
    expect(decideVisit(u("https://other.com/"), "public", [pub("example.com")])).toEqual({
      kind: "ask",
      site: "other.com",
      local: false,
    });
    expect(decideVisit(u("http://192.168.1.4/"), "private", [])).toEqual({
      kind: "ask",
      site: "192.168.1.4",
      local: true,
    });
    expect(decideVisit(u("http://127.0.0.1:9/"), "loopback", [])).toMatchObject({ local: true });
  });

  test("a site allowed as public that now resolves local asks again, with the warning", () => {
    expect(decideVisit(u("https://shop.test/"), "loopback", [pub("shop.test")])).toEqual({
      kind: "ask",
      site: "shop.test",
      local: true,
    });
  });

  test("refuses other schemes, credentials, unresolved hosts, and never-allowed addresses", () => {
    expect(decideVisit(u("file:///etc/passwd"), "public", []).kind).toBe("refuse");
    expect(decideVisit(u("https://a:b@example.com/"), "public", [pub("example.com")]).kind).toBe(
      "refuse",
    );
    expect(decideVisit(u("https://nowhere.test/"), null, [pub("nowhere.test")])).toEqual({
      kind: "refuse",
      reason: "nowhere.test cannot be found.",
    });
    expect(
      decideVisit(u("http://169.254.169.254/"), "forbidden", [loc("169.254.169.254")]).kind,
    ).toBe("refuse");
  });
});

describe("requestAllowed", () => {
  const base = { allowed: [pub("example.com")], byUser: false };
  test("a page may load public things, but only navigate to known sites", () => {
    const cdn = u("https://cdn.other.net/x.js");
    expect(requestAllowed({ ...base, url: cdn, address: "public", navigation: false })).toBe(true);
    expect(requestAllowed({ ...base, url: cdn, address: "public", navigation: true })).toBe(false);
    expect(requestAllowed({ ...base, url: cdn, address: null, navigation: false })).toBe(false);
  });

  test("a local address must be a site allowed as local, even for a picture", () => {
    const router = u("http://192.168.1.1/");
    const at = { url: router, address: "private" as const, navigation: false };
    expect(requestAllowed({ ...base, ...at })).toBe(false);
    expect(requestAllowed({ ...base, ...at, allowed: [pub("192.168.1.1")] })).toBe(false);
    expect(requestAllowed({ ...base, ...at, allowed: [loc("192.168.1.1")] })).toBe(true);
  });

  test("the user may go anywhere public, but the local rule stays", () => {
    const user = { ...base, byUser: true };
    const other = u("https://other.com/");
    const router = u("http://192.168.1.1/");
    const meta = u("http://169.254.169.254/");
    expect(requestAllowed({ ...user, url: other, address: "public", navigation: true })).toBe(true);
    expect(requestAllowed({ ...user, url: router, address: "private", navigation: true })).toBe(
      false,
    );
    expect(requestAllowed({ ...user, url: router, address: "private", navigation: false })).toBe(
      false,
    );
    expect(
      requestAllowed({
        ...user,
        allowed: [loc("192.168.1.1")],
        url: router,
        address: "private",
        navigation: true,
      }),
    ).toBe(true);
    expect(requestAllowed({ ...user, url: meta, address: "forbidden", navigation: true })).toBe(
      false,
    );
  });
});

describe("cards", () => {
  test("the site card names the site and warns for local addresses", () => {
    const card = siteCard(u("https://example.com/a"), "example.com", false);
    expect(card.title).toBe("Allow example.com for this bot");
    expect(card.warning).toBeNull();
    expect(siteCard(u("http://10.0.0.2/"), "10.0.0.2", true).warning).toContain("local network");
  });

  test("the password card never holds the text", () => {
    const card = passwordCard("example.com", "Password", "12 characters");
    expect(card.detail).toBe('12 characters into "Password"');
    expect(passwordCard("example.com", "", "1 key press").detail).toBe(
      "1 key press into a password field",
    );
  });
});
