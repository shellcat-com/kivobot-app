import { describe, expect, test } from "bun:test";
import { createHash } from "node:crypto";
import type { Item, PageItem } from "@kivobot/contracts";
import { examples } from "@kivobot/contracts/examples";
import { harness } from "../runs/test-harness";
import {
  attachPages,
  cleanLine,
  decodeEntities,
  detachPages,
  type LiveFile,
  type Located,
  megabytes,
  PAGE_WORDS,
  type PageFiles,
  type PageOthers,
  type PageRecord,
  pageKindOf,
  pagesOf,
} from ".";

// Pages (M2, T50): kinds, entity decoding, the path and size refusals, versions (sharing
// again, a change found at a run's end, the 20-version cap, the 200 MB cap, a missing file).

interface FakeFile {
  data: string;
  mtimeMs: number;
}

/** A file system in memory: one workspace per bot, links and folders by path. */
class FakeFiles implements PageFiles {
  readonly live = new Map<string, FakeFile>();
  readonly links = new Set<string>();
  readonly folders = new Set<string>();
  readonly copies = new Map<string, string>();
  readonly manifests = new Map<string, PageRecord[]>();
  private tick = 1;

  write(workspace: string, rel: string, data: string): void {
    this.live.set(`${workspace}/${rel}`, { data, mtimeMs: this.tick++ });
  }

  remove(workspace: string, rel: string): void {
    this.live.delete(`${workspace}/${rel}`);
  }

  locate(workspace: string, path: string): Located {
    const rel = path.startsWith(`${workspace}/`) ? path.slice(workspace.length + 1) : path;
    if (rel.startsWith("/") || rel.split("/").includes(".."))
      return { ok: false, problem: "outside" };
    const parts = rel.split("/");
    for (let i = 1; i <= parts.length; i++) {
      if (this.links.has(parts.slice(0, i).join("/"))) return { ok: false, problem: "link" };
    }
    if (this.folders.has(rel)) return { ok: false, problem: "folder" };
    const file = this.live.get(`${workspace}/${rel}`);
    if (!file) return { ok: false, problem: "missing" };
    return {
      ok: true,
      rel,
      full: `${workspace}/${rel}`,
      bytes: file.data.length,
      mtimeMs: file.mtimeMs,
    };
  }

  stat(workspace: string, rel: string): LiveFile | null {
    const file = this.live.get(`${workspace}/${rel}`);
    return file
      ? {
          workspace,
          rel,
          full: `${workspace}/${rel}`,
          bytes: file.data.length,
          mtimeMs: file.mtimeMs,
        }
      : null;
  }

  sha256(file: LiveFile): string {
    return createHash("sha256")
      .update(this.live.get(file.full)?.data ?? "")
      .digest("hex");
  }

  /** The other files in the page's folder and below, as [path in that folder, file]. */
  private beside(workspace: string, rel: string): Array<[string, FakeFile]> {
    const slash = rel.lastIndexOf("/");
    const folder = `${workspace}/${slash < 0 ? "" : `${rel.slice(0, slash)}/`}`;
    return [...this.live]
      .filter(([path]) => path.startsWith(folder) && path !== `${workspace}/${rel}`)
      .map(([path, file]): [string, FakeFile] => [path.slice(folder.length), file])
      .sort(([a], [b]) => a.localeCompare(b));
  }

  others(workspace: string, rel: string): PageOthers {
    const list = this.beside(workspace, rel);
    return {
      signature: list.map(([path, file]) => `${path}@${file.mtimeMs}`).join(","),
      bytes: list.reduce((sum, [, file]) => sum + file.data.length, 0),
    };
  }

  saveVersion(
    botId: string,
    pageId: string,
    version: number,
    ext: string,
    file: LiveFile,
    withOthers: boolean,
  ) {
    const data = this.live.get(file.full)?.data ?? "";
    const at = this.versionPath(botId, pageId, version, ext);
    this.copies.set(at, data);
    if (withOthers) {
      for (const [path, other] of this.beside(file.workspace, file.rel)) {
        this.copies.set(`${this.othersPath(botId, pageId, version)}/${path}`, other.data);
      }
    }
    return {
      bytes: data.length,
      sha256: createHash("sha256").update(data).digest("hex"),
      others: withOthers ? this.others(file.workspace, file.rel) : { signature: "", bytes: 0 },
    };
  }

  othersPath(botId: string, pageId: string, version: number): string {
    return `/data/pages/${botId}/${pageId}/v${version}.files`;
  }

  deleteVersion(botId: string, pageId: string, version: number, ext: string): void {
    this.copies.delete(this.versionPath(botId, pageId, version, ext));
    const others = `${this.othersPath(botId, pageId, version)}/`;
    for (const key of [...this.copies.keys()]) if (key.startsWith(others)) this.copies.delete(key);
  }

  versionPath(botId: string, pageId: string, version: number, ext: string): string {
    return `/data/pages/${botId}/${pageId}/v${version}.${ext}`;
  }

  load(botId: string): PageRecord[] {
    return structuredClone(this.manifests.get(botId) ?? []);
  }

  save(botId: string, records: readonly PageRecord[]): void {
    this.manifests.set(botId, structuredClone([...records]));
  }

  removeBot(botId: string): void {
    this.manifests.delete(botId);
    for (const key of [...this.copies.keys()]) {
      if (key.startsWith(`/data/pages/${botId}/`)) this.copies.delete(key);
    }
  }

  folderLabel(path: string): string {
    return path.replace("/tmp/kivobot-test", "~");
  }
}

function setup(limits?: { versionsPerPage?: number; pagesPerBot?: number; botBytes?: number }) {
  const h = harness();
  const files = new FakeFiles();
  const pages = attachPages(h.runtime, files, limits ? { limits } : {});
  const ws = h.bot.workspacePath;
  const share = (
    path: string,
    title = "Plan",
    summary = "The plan.",
    run: { id: string; groupId?: string | null } | null = null,
  ) => pages.share({ botId: h.bot.id, run, sessionId: null, path, title, summary });
  const card = (pageId: string): PageItem => {
    const item = h
      .chat()
      .find((i): i is Extract<Item, { kind: "page" }> => i.kind === "page" && i.pageId === pageId);
    if (!item) throw new Error("no card");
    return item;
  };
  return { h, files, pages, ws, share, card };
}

function refusal(fn: () => unknown): string {
  try {
    fn();
  } catch (error) {
    return (error as Error).message;
  }
  throw new Error("expected a refusal");
}

describe("kinds", () => {
  test("by extension, in any case", () => {
    expect(pageKindOf("plan.md")).toBe("markdown");
    expect(pageKindOf("Plan.MARKDOWN")).toBe("markdown");
    expect(pageKindOf("index.html")).toBe("html");
    expect(pageKindOf("old.HTM")).toBe("html");
    expect(pageKindOf("report.pdf")).toBe("pdf");
    expect(pageKindOf("data.csv")).toBe("csv");
    for (const name of ["a.png", "a.jpg", "a.jpeg", "a.gif", "a.webp"]) {
      expect(pageKindOf(name)).toBe("image");
    }
  });

  test("nothing else is a page", () => {
    for (const name of ["logo.svg", "notes.txt", "README", ".md", "md.", "script.js"]) {
      expect(pageKindOf(name)).toBeNull();
    }
  });

  test("sizes read as people say them", () => {
    expect(megabytes(31 * 1024 * 1024)).toBe("31 MB");
    expect(megabytes(5.2 * 1024 * 1024)).toBe("5.2 MB");
    expect(megabytes(6 * 1024 * 1024)).toBe("6 MB");
    expect(megabytes(10)).toBe("0.1 MB");
  });
});

describe("entity decoding", () => {
  test("named and numeric entities become text", () => {
    expect(decodeEntities("Plan &rarr; launch &amp; grow")).toBe("Plan → launch & grow");
    expect(decodeEntities("&#8594; &#x2192; &mdash; &lt;b&gt;")).toBe("→ → — <b>");
  });

  test("unknown and unsafe entities stay as written", () => {
    expect(decodeEntities("&nope; &#0; &#x1F; &#xD800; & alone")).toBe(
      "&nope; &#0; &#x1F; &#xD800; & alone",
    );
  });

  test("decoded once, on one line, cut to the cap", () => {
    expect(decodeEntities("&amp;rarr;")).toBe("&rarr;");
    expect(cleanLine("  a\n b  ", 80)).toBe("a b");
    expect(cleanLine("x".repeat(90), 80)).toHaveLength(80);
  });
});

describe("sharing", () => {
  test("a new page saves version 1 and puts a card in the chat with the title decoded", () => {
    const s = setup();
    s.files.write(s.ws, "notes/plan.md", "# Plan\n");
    const result = s.share("notes/plan.md", "Plan &rarr; launch &amp; grow");
    expect(result).toMatchObject({ created: true, changed: true });
    expect(result.page).toMatchObject({
      kind: "page",
      title: "Plan → launch & grow",
      pageKind: "markdown",
      fileName: "plan.md",
      path: "notes/plan.md",
      version: 1,
      bytes: 7,
      status: "shared",
    });
    expect(s.card(result.page.pageId).id).toBe(result.page.id);
    expect(s.files.copies.size).toBe(1);
    expect(s.pages.get(result.page.pageId).versions).toHaveLength(1);
  });

  test("an absolute path inside the folder works", () => {
    const s = setup();
    s.files.write(s.ws, "a.csv", "x,y\n");
    expect(s.share(`${s.ws}/a.csv`).page.path).toBe("a.csv");
  });

  test("a page shared in a group run goes in that group", () => {
    const s = setup();
    s.files.write(s.ws, "a.md", "hi");
    const { page } = s.share("a.md", "A", "B", {
      id: examples.ids.run,
      groupId: examples.ids.group,
    });
    expect(page.groupId).toBe(examples.ids.group);
    expect(page.runId).toBe(examples.ids.run);
  });

  test("refusals say what to do next", () => {
    const s = setup();
    s.files.write(s.ws, "notes.txt", "x");
    s.files.write(s.ws, "big.md", "x".repeat(5 * 1024 * 1024 + 1));
    s.files.write(s.ws, "big.png", "x".repeat(21 * 1024 * 1024));
    s.files.write(s.ws, "linked/a.md", "x");
    s.files.links.add("linked");
    s.files.folders.add("site");
    expect(refusal(() => s.share("../other/plan.md"))).toBe(
      PAGE_WORDS.outside("~/workspaces/kivo"),
    );
    expect(refusal(() => s.share("/etc/hosts"))).toContain("outside your folder");
    expect(refusal(() => s.share("linked/a.md"))).toContain("goes through a link");
    expect(refusal(() => s.share("gone.md"))).toContain("There is no file at gone.md");
    expect(refusal(() => s.share("site"))).toContain("is a folder");
    expect(refusal(() => s.share("notes.txt"))).toBe(PAGE_WORDS.wrongType);
    expect(refusal(() => s.share("big.md"))).toStartWith(
      "The file is 5 MB. Pages can be up to 20 MB",
    );
    expect(refusal(() => s.share("big.png"))).toStartWith("The file is 21 MB.");
    expect(refusal(() => s.share("notes.txt", "  ", "x"))).toBe(PAGE_WORDS.emptyTitle);
    expect(s.h.chat().some((i) => i.kind === "page")).toBe(false);
  });

  test("a bot can share at most the cap of pages", () => {
    const s = setup({ pagesPerBot: 2 });
    for (const name of ["a.md", "b.md", "c.md"]) s.files.write(s.ws, name, name);
    s.share("a.md");
    s.share("b.md");
    expect(refusal(() => s.share("c.md"))).toBe(PAGE_WORDS.tooMany.replace("200", "200"));
    // A new version of one it has is still fine.
    s.files.write(s.ws, "a.md", "changed");
    expect(s.share("a.md").page.version).toBe(2);
  });
});

describe("versions", () => {
  test("sharing the same path again after a change makes version 2 of the same card", () => {
    const s = setup();
    s.files.write(s.ws, "plan.md", "one");
    const first = s.share("plan.md");
    s.files.write(s.ws, "plan.md", "two");
    const again = s.share("plan.md", "Plan v2", "Newer.");
    expect(again).toMatchObject({ created: false, changed: true });
    expect(again.page).toMatchObject({
      id: first.page.id,
      version: 2,
      status: "updated",
      title: "Plan v2",
    });
    expect(s.h.chat().filter((i) => i.kind === "page")).toHaveLength(1);
    expect(s.pages.get(first.page.pageId).versions.map((v) => v.version)).toEqual([1, 2]);
  });

  test("after the chat was cleared, sharing again puts a new card in the chat", () => {
    const s = setup();
    s.files.write(s.ws, "plan.md", "one");
    const first = s.share("plan.md");
    s.h.store.items.deleteForBot(s.h.bot.id, "2100-01-01T00:00:00.000Z");
    expect(s.h.chat().some((i) => i.kind === "page")).toBe(false);
    s.files.write(s.ws, "plan.md", "two");
    const again = s.share("plan.md");
    expect(again.page.id).not.toBe(first.page.id);
    expect(s.card(first.page.pageId)).toMatchObject({ version: 2, status: "updated" });
  });

  test("a file that goes while it is copied is a missing file", () => {
    const s = setup();
    s.files.write(s.ws, "plan.md", "one");
    s.files.saveVersion = () => {
      throw new Error("ENOENT");
    };
    expect(refusal(() => s.share("plan.md"))).toContain("There is no file at plan.md");
  });

  test("sharing an unchanged file again keeps the version", () => {
    const s = setup();
    s.files.write(s.ws, "plan.md", "one");
    s.share("plan.md");
    const again = s.share("plan.md");
    expect(again).toMatchObject({ created: false, changed: false });
    expect(again.page.version).toBe(1);
  });

  test("a change found when a run ends saves a new version; a touch with the same bytes does not", () => {
    const s = setup();
    s.files.write(s.ws, "plan.md", "one");
    const { page } = s.share("plan.md");
    s.files.write(s.ws, "plan.md", "one");
    s.pages.checkBot(s.h.bot.id);
    expect(s.card(page.pageId).version).toBe(1);
    s.files.write(s.ws, "plan.md", "two");
    s.pages.checkBot(s.h.bot.id);
    expect(s.card(page.pageId)).toMatchObject({ version: 2, status: "updated", bytes: 3 });
  });

  test("the end of a run triggers the check", async () => {
    const s = setup();
    s.files.write(s.ws, "plan.md", "one");
    const { page } = s.share("plan.md");
    s.files.write(s.ws, "plan.md", "two!");
    const run = {
      ...examples.run,
      id: "01KRVN0000000000000000END1",
      botId: s.h.bot.id,
      status: "completed" as const,
    };
    s.h.runtime.hub.commit((emit) => emit({ type: "run.updated", run }));
    await s.h.until(() => s.card(page.pageId).version === 2, "the new version");
  });

  test("at most 20 versions per page: the oldest go", () => {
    const s = setup({ versionsPerPage: 3 });
    s.files.write(s.ws, "plan.md", "v1");
    const { page } = s.share("plan.md");
    for (let i = 2; i <= 5; i++) {
      s.files.write(s.ws, "plan.md", `v${i}`);
      s.pages.checkBot(s.h.bot.id);
    }
    expect(s.pages.get(page.pageId).versions.map((v) => v.version)).toEqual([3, 4, 5]);
    expect(s.files.copies.size).toBe(3);
    expect(refusal(() => s.pages.version(s.pages.get(page.pageId).record, 1))).toContain(
      "no longer kept",
    );
  });

  test("the bot cap removes the oldest versions across pages, never the newest of a page", () => {
    const s = setup({ botBytes: 10 });
    s.files.write(s.ws, "a.md", "aaaa");
    const a = s.share("a.md").page;
    s.files.write(s.ws, "b.md", "bbbb");
    const b = s.share("b.md").page;
    // 8 bytes kept. A new version of b (4 bytes) passes 10, so b's version 1 goes.
    s.files.write(s.ws, "b.md", "BBBB");
    s.pages.checkBot(s.h.bot.id);
    expect(s.pages.get(b.pageId).versions.map((v) => v.version)).toEqual([2]);
    expect(s.pages.get(a.pageId).versions.map((v) => v.version)).toEqual([1]);
    // A third page would pass the cap with only newest versions left: refused.
    s.files.write(s.ws, "c.md", "cccc");
    expect(refusal(() => s.share("c.md"))).toBe(PAGE_WORDS.tooManyBytes);
  });

  test("an HTML page's other files are copied with each version; a change in one is a new version", () => {
    const s = setup();
    s.files.write(s.ws, "site/index.html", "<h1>Hi</h1>");
    s.files.write(s.ws, "site/app.js", "one");
    s.files.write(s.ws, "notes.md", "not beside the page");
    const { page } = s.share("site/index.html");
    const dir = (version: number) => s.files.othersPath(s.h.bot.id, page.pageId, version);
    expect(s.files.copies.get(`${dir(1)}/app.js`)).toBe("one");
    expect([...s.files.copies.keys()].some((key) => key.endsWith("notes.md"))).toBe(false);
    // Nothing changed: no new version.
    s.pages.checkBot(s.h.bot.id);
    expect(s.pages.get(page.pageId).versions).toHaveLength(1);
    // Only the script changed. At a run's end that is not a new version, and version 1 still
    // shows "one": the live file is never what a version shows.
    s.files.write(s.ws, "site/app.js", "two");
    s.pages.checkBot(s.h.bot.id);
    expect(s.pages.get(page.pageId).versions).toHaveLength(1);
    expect(s.files.copies.get(`${dir(1)}/app.js`)).toBe("one");
    // Sharing the page again takes the new script as version 2.
    expect(s.share("site/index.html")).toMatchObject({ created: false, changed: true });
    expect(s.pages.get(page.pageId).versions.map((v) => v.version)).toEqual([1, 2]);
    expect(s.files.copies.get(`${dir(1)}/app.js`)).toBe("one");
    expect(s.files.copies.get(`${dir(2)}/app.js`)).toBe("two");
    // A Markdown page takes nothing with it.
    s.files.write(s.ws, "site/readme.md", "# Read me");
    const md = s.share("site/readme.md").page;
    expect(s.pages.get(md.pageId).record.otherBytes).toBeUndefined();
  });

  test("the other files count toward the bot cap and go with their version", () => {
    const s = setup({ botBytes: 20 });
    s.files.write(s.ws, "site/index.html", "aaaa");
    s.files.write(s.ws, "site/app.js", "bbbbbb");
    const { page } = s.share("site/index.html");
    expect(s.pages.get(page.pageId).record.otherBytes).toEqual({ "1": 6 });
    // 10 bytes kept. Version 2 is 10 more: 20, within the cap. Version 3 would make 30, so
    // version 1 goes, with its other files.
    s.files.write(s.ws, "site/index.html", "AAAA");
    s.pages.checkBot(s.h.bot.id);
    s.files.write(s.ws, "site/index.html", "CCCC");
    s.pages.checkBot(s.h.bot.id);
    const { record } = s.pages.get(page.pageId);
    expect(record.versions.map((v) => v.version)).toEqual([2, 3]);
    expect(record.otherBytes).toEqual({ "2": 6, "3": 6 });
    expect([...s.files.copies.keys()].filter((key) => key.includes(".files/")).sort()).toEqual([
      `${s.files.othersPath(s.h.bot.id, page.pageId, 2)}/app.js`,
      `${s.files.othersPath(s.h.bot.id, page.pageId, 3)}/app.js`,
    ]);
    // A page whose other files alone pass the cap is refused.
    s.files.write(s.ws, "big/index.html", "a");
    s.files.write(s.ws, "big/data.json", "x".repeat(30));
    expect(refusal(() => s.share("big/index.html"))).toBe(PAGE_WORDS.tooManyBytes);
  });

  test("a file that is gone marks the card missing; its versions stay readable; it can come back", () => {
    const s = setup();
    s.files.write(s.ws, "plan.md", "one");
    const { page } = s.share("plan.md");
    s.files.remove(s.ws, "plan.md");
    s.pages.checkBot(s.h.bot.id);
    expect(s.card(page.pageId).status).toBe("missing");
    const { record } = s.pages.get(page.pageId);
    expect(s.files.copies.get(s.pages.versionPath(record, s.pages.version(record)))).toBe("one");
    s.files.write(s.ws, "plan.md", "one");
    s.pages.checkBot(s.h.bot.id);
    expect(s.card(page.pageId)).toMatchObject({ status: "shared", version: 1 });
  });

  test("pages survive a restart of the service and go with a deleted bot", async () => {
    const s = setup();
    s.files.write(s.ws, "plan.md", "one");
    const { page } = s.share("plan.md");
    detachPages(s.h.runtime);
    const again = attachPages(s.h.runtime, s.files);
    expect(again.get(page.pageId).page.title).toBe("Plan");
    await s.h.runtime.bots.delete(s.h.bot.id);
    expect(pagesOf(s.h.runtime)?.record(page.pageId)).toBeNull();
    expect(s.files.manifests.has(s.h.bot.id)).toBe(false);
    expect(s.files.copies.size).toBe(0);
  });
});
