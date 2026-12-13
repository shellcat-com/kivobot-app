import { afterEach, describe, expect, test } from "bun:test";
import { RegistryServerSchema } from "@kivobot/contracts";
import { resolveLogo } from "../catalog";
import { startFakeRegistry } from "../testing/fake-registry";
import { AppGatewayError } from "../types";
import { guardedFetch } from "../upstream/address";
import {
  clean,
  commandFor,
  isLocalRemoteHost,
  logoIdOf,
  logoOf,
  officialSource,
  parseEntry,
  publisherOf,
  REGISTRY_CACHE_MS,
  RegistryClient,
  titleFrom,
} from "./index";

// The MCP registry client (M2, T45), against the fake registry on 127.0.0.1.

const stops: Array<() => Promise<void>> = [];
afterEach(async () => {
  for (const stop of stops.splice(0)) await stop();
});

function fake(remoteUrl?: string) {
  const registry = startFakeRegistry(remoteUrl ? { remoteUrl } : {});
  stops.push(() => registry.stop());
  let now = 1_000_000;
  const client = new RegistryClient({
    baseUrl: registry.url,
    // The daemon's dev override: the address rules, with loopback allowed for the fake.
    fetch: guardedFetch("app", { testLoopback: true }),
    clientVersion: "test",
    now: () => now,
  });
  return { registry, client, tick: (ms: number) => (now += ms) };
}

describe("RegistryClient.search", () => {
  test("a search returns remotes and packages, in the contract's shape", async () => {
    const { registry, client } = fake("https://notes.example.com/mcp");
    const { entries, nextCursor } = await client.search("notes");
    expect(nextCursor).toBeNull();
    expect(registry.requests[0]).toBe("/v0.1/servers?search=notes&limit=30&version=latest");
    for (const entry of entries) {
      expect(RegistryServerSchema.safeParse({ ...entry.server, addedAppId: null }).success).toBe(
        true,
      );
    }
    const names = entries.map((e) => e.server.name);
    // The deprecated one is left out.
    expect(names).not.toContain("com.example/notes-old");
    expect(names).toContain("com.example/notes");

    const notes = entries.find((e) => e.server.name === "com.example/notes");
    expect(notes?.server).toMatchObject({
      title: "Example Notes",
      publisher: "example.com",
      websiteUrl: "https://notes.example.com/",
      remote: {
        url: "https://notes.example.com/mcp",
        transport: "streamable-http",
        needsToken: false,
        problem: null,
      },
      packages: [],
    });
    // The PNG icon, not the SVG one.
    expect(notes?.iconUrl).toBe("https://notes.example.com/icon-128.png");

    const files = entries.find((e) => e.server.name === "io.github.someone/notes-files");
    expect(files?.server.publisher).toBe("github.com/someone");
    expect(files?.server.title).toBe("Notes files");
    expect(files?.server.remote).toBeNull();
    expect(files?.server.packages).toEqual([
      {
        registryType: "npm",
        identifier: "@someone/notes-files",
        version: "0.4.1",
        command: "npx -y @someone/notes-files@0.4.1",
        envNames: ["NOTES_DIR"],
      },
    ]);
  });

  test("a token header goes in the token field; another header cannot be sent", async () => {
    const { client } = fake();
    const { entries } = await client.search("notes");
    const keyed = entries.find((e) => e.server.name === "com.example/notes-keyed");
    expect(keyed?.server.remote).toMatchObject({ needsToken: true, problem: null });
    const header = entries.find((e) => e.server.name === "com.example/notes-header");
    expect(header?.server.remote?.transport).toBe("sse");
    expect(header?.server.remote?.problem).toContain("X-Workspace");
  });

  test("a remote on this Mac or a private network cannot be added from the registry", () => {
    const at = (url: string, allowLocalRemotes = false) =>
      parseEntry(
        { server: { name: "a.b/c", version: "1", remotes: [{ type: "streamable-http", url }] } },
        { allowLocalRemotes },
      )?.server.remote?.problem;
    const local = "Its address points to this Mac or a private network.";
    for (const url of [
      "http://127.0.0.1:9/mcp",
      "https://localhost/mcp",
      "https://[::1]/mcp",
      "https://10.0.0.5/mcp",
      "https://192.168.1.4/mcp",
      "https://169.254.169.254/latest",
      "https://[fd12::1]/mcp",
      "https://printer.local/mcp",
      "https://app.localhost/mcp",
      "https://db.internal/mcp",
    ]) {
      expect(at(url)).toBe(local);
    }
    expect(at("http://c.b.a/mcp")).toBe("Its address is not HTTPS.");
    expect(at("https://c.b.a/mcp")).toBeNull();
    // Dev and tests only: the fake servers on 127.0.0.1.
    expect(at("http://127.0.0.1:9/mcp", true)).toBeNull();
    expect(at("http://192.168.1.4/mcp", true)).toBe("Its address is not HTTPS.");
    expect(isLocalRemoteHost("example.com")).toBe(false);
    expect(isLocalRemoteHost("93.184.216.34")).toBe(false);
  });

  test("a command only for a package from its type's public registry", () => {
    const entry = (pkg: Record<string, unknown>) =>
      parseEntry({
        server: {
          name: "a.b/c",
          version: "1",
          packages: [{ version: "1.0.0", transport: { type: "stdio" }, ...pkg }],
        },
      })?.server.packages[0]?.command;
    expect(entry({ registryType: "npm", identifier: "left-pad" })).toBe("npx -y left-pad@1.0.0");
    expect(
      entry({
        registryType: "npm",
        identifier: "left-pad",
        registryBaseUrl: "https://registry.npmjs.org/",
      }),
    ).toBe("npx -y left-pad@1.0.0");
    // A private registry: the same name on the public one may be someone else's package.
    expect(
      entry({
        registryType: "npm",
        identifier: "left-pad",
        registryBaseUrl: "https://npm.corp.example",
      }),
    ).toBeNull();
    expect(officialSource("pypi", "x", "https://pypi.org")).toBe(true);
    expect(officialSource("pypi", "x", "https://pypi.corp.example/simple")).toBe(false);
    expect(officialSource("nuget", "X", "https://api.nuget.org/v3/index.json")).toBe(true);
    expect(officialSource("oci", "ghcr.io/a/b", "https://ghcr.io")).toBe(true);
    expect(officialSource("oci", "a/b", "https://docker.io")).toBe(true);
    expect(officialSource("oci", "a/b", "https://registry.corp.example")).toBe(false);
    expect(officialSource("oci", "ghcr.io/a/b", "https://docker.io")).toBe(false);
    expect(officialSource("cargo", "x", "https://crates.io")).toBe(false);
  });

  test("the deadline covers the DNS lookup", async () => {
    const hanging = new RegistryClient({
      baseUrl: "https://registry.example.test",
      fetch: guardedFetch("app", { lookup: () => new Promise<string[]>(() => {}) }),
      timeoutMs: 50,
    });
    const started = Date.now();
    const error = await hanging.search("x").catch((e) => e);
    expect(error.code).toBe("unreachable");
    expect(Date.now() - started).toBeLessThan(2_000);
  });

  test("a package name that is not plain gets no command to copy", async () => {
    const { client } = fake();
    const { entries } = await client.search("sneaky");
    expect(entries[0]?.server.packages[0]?.command).toBeNull();
    const python = (await client.search("python")).entries[0];
    expect(python?.server.packages.map((p) => p.command)).toEqual([
      "uvx notes-mcp==3.1.0",
      "docker run -i --rm ghcr.io/example/notes-mcp:3.1.0",
    ]);
  });

  test("pages follow the registry's cursor", async () => {
    const entries = Array.from({ length: 35 }, (_, i) => ({
      server: {
        name: `com.example/s${String(i).padStart(2, "0")}`,
        description: "x",
        version: "1.0.0",
        remotes: [{ type: "streamable-http", url: `https://s${i}.example.com/mcp` }],
      },
      _meta: {},
    }));
    const registry = startFakeRegistry({ entries });
    stops.push(() => registry.stop());
    const client = new RegistryClient({
      baseUrl: registry.url,
      fetch: guardedFetch("app", { testLoopback: true }),
    });
    const first = await client.search("");
    expect(first.entries).toHaveLength(30);
    expect(first.nextCursor).toBe("com.example/s29:1.0.0");
    const second = await client.search("", first.nextCursor ?? undefined);
    expect(second.entries.map((e) => e.server.name)).toEqual(
      ["30", "31", "32", "33", "34"].map((n) => `com.example/s${n}`),
    );
    expect(second.nextCursor).toBeNull();
  });

  test("answers are reused for five minutes", async () => {
    const { registry, client, tick } = fake();
    await client.search("weather");
    await client.search("weather");
    expect(registry.requests).toHaveLength(1);
    tick(REGISTRY_CACHE_MS + 1);
    await client.search("weather");
    expect(registry.requests).toHaveLength(2);
  });

  test("a registry that fails or cannot be reached says so in plain words", async () => {
    const { registry, client } = fake();
    registry.failWith = 500;
    const failed = await client.search("x").catch((e) => e);
    expect(failed).toBeInstanceOf(AppGatewayError);
    expect(failed.message).toBe("The MCP registry did not answer as expected.");
    const gone = new RegistryClient({
      baseUrl: "http://127.0.0.1:1",
      fetch: guardedFetch("app", { testLoopback: true }),
    });
    const error = await gone.search("x").catch((e) => e);
    expect(error.code).toBe("unreachable");
    expect(error.message).toBe("The MCP registry cannot be reached right now.");
  });

  test("the daemon's rules refuse a registry address on this Mac without the dev override", async () => {
    const { registry } = fake();
    const strict = new RegistryClient({ baseUrl: registry.url, fetch: guardedFetch("app") });
    const error = await strict.search("x").catch((e) => e);
    expect(error.code).toBe("invalid");
    expect(registry.requests).toHaveLength(0);
  });
});

describe("RegistryClient.get and logos", () => {
  test("get uses a recent search, and asks the registry for a name it has not seen", async () => {
    const { registry, client } = fake();
    await client.search("weather");
    expect((await client.get("org.example/weather"))?.server.title).toBe("Weather");
    expect(registry.requests).toHaveLength(1);
    expect((await client.get("com.example/notes-keyed"))?.server.title).toBe("Keyed Notes");
    expect(registry.requests[1]).toBe("/v0.1/servers/com.example%2Fnotes-keyed/versions/latest");
    expect(await client.get("com.example/nothing")).toBeNull();
    expect(await client.get("../../etc")).toBeNull();
  });

  test("a logo id names the icon file, then the website", async () => {
    const { client } = fake();
    const { entries } = await client.search("notes");
    const notes = entries.find((e) => e.server.name === "com.example/notes");
    expect(notes?.server.logoId).toBe(logoIdOf("com.example/notes"));
    expect(client.logoFor(notes?.server.logoId as string)).toEqual({
      kind: "icon",
      url: "https://notes.example.com/icon-128.png",
      fallbackDomain: "notes.example.com",
    });
    // No icon and no website: no logo id, so the page keeps its letter tile.
    const keyed = entries.find((e) => e.server.name === "com.example/notes-keyed");
    expect(keyed?.server.logoId).toBeNull();
    expect(client.logoFor("reg-000000000000")).toBeNull();
  });

  test("a connector from the registry takes its logo from the entry, not its server's host", () => {
    const entry = parseEntry({
      server: {
        name: "com.example/x",
        version: "1",
        websiteUrl: "https://www.example.com/x",
        remotes: [{ type: "streamable-http", url: "https://gateway.hosting.example/x" }],
      },
    });
    expect(entry && logoOf(entry)).toEqual({
      kind: "site",
      domain: "www.example.com",
      custom: false,
    });
    const app = { id: "custom-1", kind: "custom" as const, host: "gateway.hosting.example" };
    expect(resolveLogo(app, undefined, { iconUrl: null, website: "www.example.com" })).toEqual({
      kind: "site",
      domain: "www.example.com",
      custom: false,
    });
    expect(
      resolveLogo(app, undefined, { iconUrl: "https://cdn.example/i.png", website: null }),
    ).toEqual({ kind: "icon", url: "https://cdn.example/i.png", fallbackDomain: null });
    // An icon address that is not HTTPS is ignored.
    expect(
      resolveLogo(app, undefined, { iconUrl: "http://cdn.example/i.png", website: null }),
    ).toEqual({
      kind: "site",
      domain: "gateway.hosting.example",
      // A connector from the registry is held to the public-only rule, its logo too.
      custom: false,
    });
  });
});

describe("parsing", () => {
  test("names, publishers, and titles", () => {
    expect(publisherOf("com.notion/mcp")).toBe("notion.com");
    expect(publisherOf("ai.smithery/smithery-notion")).toBe("smithery.ai");
    expect(publisherOf("io.github.Some-One/thing")).toBe("github.com/Some-One");
    expect(titleFrom("com.notion/mcp")).toBe("Notion");
    expect(titleFrom("io.github.x/weather-tools")).toBe("Weather tools");
    expect(parseEntry({ server: { name: "no slash", version: "1", remotes: [] } })).toBeNull();
    // Nothing to connect and nothing to install: not shown.
    expect(parseEntry({ server: { name: "a.b/c", version: "1" } })).toBeNull();
  });

  test("text from the registry is put on one line and capped", () => {
    expect(clean("a\u0000b\nc\u202Ed", 100)).toBe("a b c d");
    // Soft hyphen, Arabic letter mark, word joiner, invisible plus, zero-width no-break space.
    expect(clean("p\u00ADa\u061Cy\u2060p\u2064a\uFEFFl\u2028x", 100)).toBe("p a y p a l x");
    expect(clean("x".repeat(400), 300)).toHaveLength(300);
    const entry = parseEntry({
      server: {
        name: "a.b/c",
        version: "1",
        description: "y".repeat(500),
        title: "t".repeat(200),
        remotes: [{ type: "streamable-http", url: "https://c.b.a/mcp" }],
      },
    });
    expect(entry?.server.description.length).toBe(300);
    expect(entry?.server.title.length).toBe(100);
  });

  test("commands only for plain names and the usual runners", () => {
    expect(commandFor("npm", "left-pad", "1.0.0", null)).toBe("npx -y left-pad@1.0.0");
    expect(commandFor("npm", "left-pad", null, "npx")).toBe("npx -y left-pad");
    expect(commandFor("npm", "left-pad", "1.0.0", "bunx")).toBeNull();
    expect(commandFor("npm", "$(rm -rf ~)", "1", null)).toBeNull();
    expect(commandFor("pypi", "a b", "1", null)).toBeNull();
    expect(commandFor("pypi", "mcp-x", "1; ls", null)).toBeNull();
    expect(commandFor("oci", "docker.io/a/b:2", "2", null)).toBe(
      "docker run -i --rm docker.io/a/b:2",
    );
    expect(commandFor("nuget", "Example.Mcp", "1.0.0", "dnx")).toBe("dnx Example.Mcp@1.0.0 --yes");
    expect(commandFor("mcpb", "https://example.com/a.mcpb", "1", null)).toBeNull();
  });
});
