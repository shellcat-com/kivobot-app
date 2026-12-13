import { afterEach, describe, expect, test } from "bun:test";
import { mkdirSync, mkdtempSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { RpcParams } from "@kivobot/contracts";
import type { RpcContext } from "./types";
import { hasOwnApp, isOpenable, workspaceFile, workspaceHandlers } from "./workspace";

/** macOS, and no file carries its own "Open with" app. No test runs the real `open`. */
const MAC = ["darwin", async () => false] as const;

const dirs: string[] = [];
afterEach(() => {
  for (const dir of dirs.splice(0)) rmSync(dir, { recursive: true, force: true });
});

/** A workspace with notes/plan.md, a file outside it, and two links that lead out. */
function setup() {
  const dir = mkdtempSync(join(tmpdir(), "kivobot-workspace-"));
  dirs.push(dir);
  const root = join(dir, "ws");
  mkdirSync(join(root, "notes"), { recursive: true });
  writeFileSync(join(root, "notes/plan.md"), "# Plan\n");
  writeFileSync(join(dir, "secret.txt"), "not yours\n");
  symlinkSync(join(dir, "secret.txt"), join(root, "link.txt"));
  symlinkSync(dir, join(root, "out"));
  return { dir, root };
}

function context(root: string, dev = false): RpcContext {
  return {
    store: { bots: { get: (id: string) => (id === "bot1" ? { workspacePath: root } : null) } },
    config: { dev, noRealEngines: dev },
  } as unknown as RpcContext;
}

function call(
  handlers: ReturnType<typeof workspaceHandlers>,
  params: RpcParams<"workspace.reveal">,
  ctx: RpcContext,
) {
  const handler = handlers["workspace.reveal"];
  if (!handler) throw new Error("no handler");
  return handler(params, ctx);
}

function failure(fn: () => unknown): { code: string } | null {
  try {
    fn();
    return null;
  } catch (error) {
    return error as { code: string };
  }
}

describe("workspace.reveal", () => {
  test("a file inside the workspace resolves", () => {
    const { root } = setup();
    expect(workspaceFile(root, "notes/plan.md")).toBe(join(root, "notes/plan.md"));
  });

  test("refuses a path outside the workspace, with .., or absolute", () => {
    const { root } = setup();
    expect(failure(() => workspaceFile(root, "../secret.txt"))?.code).toBe("invalid");
    expect(failure(() => workspaceFile(root, "notes/../../secret.txt"))?.code).toBe("invalid");
    expect(failure(() => workspaceFile(root, "/etc/hosts"))?.code).toBe("invalid");
    expect(failure(() => workspaceFile(root, "./notes/plan.md"))?.code).toBe("invalid");
  });

  test("refuses a link, and a path through a linked folder", () => {
    const { root } = setup();
    expect(failure(() => workspaceFile(root, "link.txt"))?.code).toBe("invalid");
    expect(failure(() => workspaceFile(root, "out/secret.txt"))?.code).toBe("invalid");
  });

  test("refuses a file that is not there", () => {
    const { root } = setup();
    expect(failure(() => workspaceFile(root, "notes/gone.md"))?.code).toBe("not_found");
  });

  test("open and reveal run /usr/bin/open with an argument list", async () => {
    const { root } = setup();
    const calls: string[][] = [];
    const handlers = workspaceHandlers(
      async (args) => {
        calls.push(args);
        return 0;
      },
      ...MAC,
    );
    const ctx = context(root);
    await call(handlers, { botId: "bot1", path: "notes/plan.md", action: "open" }, ctx);
    await call(handlers, { botId: "bot1", path: "notes/plan.md", action: "reveal" }, ctx);
    expect(calls).toEqual([[join(root, "notes/plan.md")], ["-R", join(root, "notes/plan.md")]]);
  });

  test("only the short list of file types counts as safe to open", () => {
    for (const name of ["a.md", "A.MD", "notes/b.markdown", "c.txt", "d.csv", "e.tsv", "f.json"])
      expect(isOpenable(name)).toBe(true);
    for (const name of ["g.log", "h.pdf", "i.png", "j.jpg", "k.jpeg", "l.gif", "m.webp", "n.heic"])
      expect(isOpenable(name)).toBe(true);
    for (const name of [
      "run.command",
      "Tool.app",
      "site.webloc",
      "page.html",
      "page.htm",
      "art.svg",
      "feed.xml",
      "run.sh",
      "tool",
      ".md",
      "notes.md.command",
      "Setup.pkg",
      "disk.dmg",
      "job.workflow",
      "x.terminal",
      "y.inetloc",
    ])
      expect(isOpenable(name)).toBe(false);
  });

  test("a script, an app, a link file, a web page, and a bare program are never launched", async () => {
    const { root } = setup();
    writeFileSync(join(root, "run.command"), "#!/bin/sh\necho no\n", { mode: 0o755 });
    mkdirSync(join(root, "Tool.app/Contents/MacOS"), { recursive: true });
    writeFileSync(join(root, "Tool.app/Contents/MacOS/Tool"), "#!/bin/sh\n", { mode: 0o755 });
    writeFileSync(join(root, "site.webloc"), "<plist></plist>\n");
    writeFileSync(join(root, "page.html"), "<script>1</script>\n");
    writeFileSync(join(root, "art.svg"), "<svg><script>1</script></svg>\n");
    writeFileSync(join(root, "tool"), "#!/bin/sh\necho no\n", { mode: 0o755 });
    // A folder whose name ends in a safe type is still a folder.
    mkdirSync(join(root, "folder.md"));
    const calls: string[][] = [];
    const handlers = workspaceHandlers(
      async (args) => {
        calls.push(args);
        return 0;
      },
      ...MAC,
    );
    const ctx = context(root);
    const names = [
      "run.command",
      "Tool.app",
      "site.webloc",
      "page.html",
      "art.svg",
      "tool",
      "folder.md",
      "notes",
    ];
    for (const path of names) await call(handlers, { botId: "bot1", path, action: "open" }, ctx);
    // Each one was shown in Finder. None was passed to `open` without -R.
    expect(calls).toEqual(names.map((name) => ["-R", join(root, name)]));
  });

  test("a safe file with its own Open with app is shown, not opened", async () => {
    const { root } = setup();
    const calls: string[][] = [];
    const handlers = workspaceHandlers(
      async (args) => {
        calls.push(args);
        return 0;
      },
      "darwin",
      async () => true,
    );
    await call(handlers, { botId: "bot1", path: "notes/plan.md", action: "open" }, context(root));
    expect(calls).toEqual([["-R", join(root, "notes/plan.md")]]);
  });

  test.skipIf(process.platform !== "darwin")(
    "finds a file's own Open with app from its attribute",
    async () => {
      const { root } = setup();
      const file = join(root, "notes/plan.md");
      expect(await hasOwnApp(file)).toBe(false);
      const set = Bun.spawn(
        ["/usr/bin/xattr", "-w", "com.apple.LaunchServices.OpenWith", "x", file],
        { stdout: "ignore", stderr: "ignore" },
      );
      expect(await set.exited).toBe(0);
      expect(await hasOwnApp(file)).toBe(true);
    },
  );

  test("never opens a refused path, and refuses an unknown bot", async () => {
    const { root } = setup();
    const calls: string[][] = [];
    const handlers = workspaceHandlers(
      async (args) => {
        calls.push(args);
        return 0;
      },
      ...MAC,
    );
    const ctx = context(root);
    await expect(
      call(handlers, { botId: "bot1", path: "../secret.txt", action: "open" }, ctx),
    ).rejects.toMatchObject({ code: "invalid" });
    await expect(
      call(handlers, { botId: "nobody", path: "notes/plan.md", action: "open" }, ctx),
    ).rejects.toMatchObject({ code: "not_found" });
    expect(calls).toEqual([]);
  });

  test("is not available off macOS, and a failed open is an error", async () => {
    const { root } = setup();
    const params = { botId: "bot1", path: "notes/plan.md", action: "open" as const };
    await expect(
      call(
        workspaceHandlers(async () => 0, "linux"),
        params,
        context(root),
      ),
    ).rejects.toMatchObject({ code: "not_implemented" });
    await expect(
      call(
        workspaceHandlers(async () => 1, ...MAC),
        params,
        context(root),
      ),
    ).rejects.toMatchObject({ code: "internal" });
  });

  test("a test daemon says what it would open and opens nothing", async () => {
    const { root } = setup();
    const calls: string[][] = [];
    const handlers = workspaceHandlers(
      async (args) => {
        calls.push(args);
        return 0;
      },
      ...MAC,
    );
    const result = await call(
      handlers,
      { botId: "bot1", path: "notes/plan.md", action: "reveal" },
      context(root, true),
    );
    expect(result).toEqual({ ok: true });
    expect(calls).toEqual([]);
  });
});
