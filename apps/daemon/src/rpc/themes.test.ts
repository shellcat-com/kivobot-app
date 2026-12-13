import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { existsSync, mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { examples } from "@kivobot/contracts/examples";
import { writeZip } from "@kivobot/core/themes";
import { configFromEnv } from "../config";
import { type Daemon, startDaemon } from "../server";
import { RpcError_, signIn, TestClient } from "../testing/ws-client";
import { toDraft } from "./themes";

// Custom themes and community themes over the socket (T27), with a fake Open VSX.

const VSIX = writeZip({
  "extension/package.json": JSON.stringify({
    contributes: {
      themes: [
        { label: "Fjord Night", uiTheme: "vs-dark", path: "./themes/night.json" },
        { label: "Fjord Day", uiTheme: "vs", path: "./themes/day.json" },
      ],
    },
  }),
  "extension/themes/night.json": `{
    // a comment, as VS Code theme files have
    "colors": { "editor.background": "#1b2430", "focusBorder": "#7fb4ca", },
  }`,
  "extension/themes/day.json": JSON.stringify({ colors: { "editor.background": "#fbfaf7" } }),
});

describe("themes over the socket", () => {
  let dir: string;
  let daemon: Daemon;
  let c: TestClient;
  let vsx: ReturnType<typeof Bun.serve>;
  const asked: string[] = [];

  beforeAll(async () => {
    vsx = Bun.serve({
      port: 0,
      fetch(req) {
        const url = new URL(req.url);
        asked.push(url.pathname);
        if (url.pathname === "/api/-/search") {
          return Response.json({
            extensions: [
              {
                namespace: "fjord",
                name: "fjord-theme",
                version: "2.0.0",
                displayName: "Fjord",
                description: "Cold blues",
                downloadCount: 1234,
              },
            ],
          });
        }
        if (url.pathname === "/api/fjord/fjord-theme/2.0.0") {
          return Response.json({ files: { download: `${url.origin}/dl/fjord.vsix` } });
        }
        if (url.pathname === "/dl/fjord.vsix")
          return new Response(new Blob([VSIX as Uint8Array<ArrayBuffer>]));
        return new Response("", { status: 404 });
      },
    });
    process.env.KIVOBOT_OPENVSX_URL = `http://127.0.0.1:${vsx.port}`;
    dir = mkdtempSync(join(tmpdir(), "kivobotd-themes-"));
    const config = configFromEnv({
      KIVOBOT_DEV: "1",
      KIVOBOT_PORT: "0",
      KIVOBOT_DATA_DIR: dir,
      KIVOBOT_WORKSPACE_DIR: join(dir, "workspaces"),
      KIVOBOT_WEB_DIR: join(dir, "no-web"),
    });
    daemon = await startDaemon(config, { connectionCatalog: [] });
    c = await TestClient.connect(daemon.origin, await signIn(daemon.launchUrl()));
    const snap = await c.request("app.snapshot", {});
    await c.request("app.subscribe", { sinceSeq: snap.lastSeq });
  });
  afterAll(async () => {
    c.close();
    await daemon.stop();
    vsx.stop(true);
    delete process.env.KIVOBOT_OPENVSX_URL;
    rmSync(dir, { recursive: true, force: true });
  });

  test("save, list, and remove, each with theme.changed", async () => {
    const { id: _i, createdAt: _c, updatedAt: _u, ...draft } = examples.customTheme;
    expect(await c.request("themes.list", {})).toEqual({ themes: [] });
    const before = c.events.length;
    const saved = await c.request("themes.save", draft);
    expect(saved.name).toBe("Harbour");
    expect(existsSync(join(dir, "themes", `${saved.id}.json`))).toBe(true);
    await c.until(() =>
      c.events
        .slice(before)
        .some((e) => e.e.type === "theme.changed" && e.e.theme?.id === saved.id),
    );
    expect((await c.request("themes.list", {})).themes).toEqual([saved]);
    const renamed = await c.request("themes.save", { ...draft, id: saved.id, name: "Harbour 2" });
    expect(renamed.createdAt).toBe(saved.createdAt);
    expect(await c.request("themes.remove", { id: saved.id })).toEqual({ ok: true });
    await c.until(() =>
      c.events.some(
        (e) => e.e.type === "theme.changed" && e.e.id === saved.id && e.e.theme === null,
      ),
    );
    await expect(c.request("themes.remove", { id: saved.id })).rejects.toBeInstanceOf(RpcError_);
  });

  test("save refuses CSS the text pass refuses", async () => {
    const { id: _i, createdAt: _c, updatedAt: _u, ...draft } = examples.customTheme;
    await expect(
      c.request("themes.save", { ...draft, css: '.a { content: "x\n} body { display: none }' }),
    ).rejects.toThrow(/without its pair/);
    await expect(c.request("themes.save", { ...draft, css: "é".repeat(10_241) })).rejects.toThrow(
      "Custom CSS can be at most 20 KB.",
    );
  });

  test("search reads the result's theme for its preview colours", async () => {
    const { results } = await c.request("themes.searchCommunity", { query: "fjord" });
    expect(results).toEqual([
      {
        extensionId: "fjord.fjord-theme",
        version: "2.0.0",
        name: "Fjord",
        publisher: "fjord",
        description: "Cold blues",
        downloads: 1234,
        colors: [expect.any(String), expect.any(String), expect.any(String), "#7fb4ca"],
      },
    ]);
    expect(results[0]?.colors[0]).toBe("#1b2430");
  });

  test("import gives every theme in the extension as a draft, or the one asked for", async () => {
    const downloads = asked.filter((p) => p.endsWith(".vsix")).length;
    const { drafts } = await c.request("themes.importCommunity", {
      extensionId: "fjord.fjord-theme",
      version: "2.0.0",
    });
    expect(drafts.map((d) => [d.name, d.scheme])).toEqual([
      ["Fjord Night", "dark"],
      ["Fjord Day", "light"],
    ]);
    expect(drafts[0]?.source).toEqual({
      kind: "openvsx",
      extensionId: "fjord.fjord-theme",
      version: "2.0.0",
    });
    // The search already read it, so nothing is downloaded again.
    expect(asked.filter((p) => p.endsWith(".vsix")).length).toBe(downloads);
    const one = await c.request("themes.importCommunity", {
      extensionId: "fjord.fjord-theme",
      version: "2.0.0",
      label: "Fjord Day",
    });
    expect(one.drafts.map((d) => d.name)).toEqual(["Fjord Day"]);
    await expect(
      c.request("themes.importCommunity", { extensionId: "fjord.none", version: "1.0.0" }),
    ).rejects.toThrow("That theme was not found on Open VSX.");
  });

  test("toDraft takes the scheme from uiTheme when the file has no type", () => {
    const d = toDraft(
      { label: "Plain", uiTheme: "vs", text: '{"colors":{"editor.background":"#202020"}}' },
      { extensionId: "a.b", version: "1" },
    );
    expect(d?.scheme).toBe("light");
    expect(
      toDraft({ label: "Bad", uiTheme: "vs", text: "{" }, { extensionId: "a.b", version: "1" }),
    ).toBeNull();
  });
});
