import { Database } from "bun:sqlite";
import { afterEach, beforeEach, describe, expect, test } from "bun:test";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { Item, SearchKind } from "@kivobot/contracts";
import { examples } from "@kivobot/contracts/examples";
import { openStore, type Store } from "../store";
import { matchExpression, parseQuery, readSnippet } from "./query";
import { SEARCH_DROP, SEARCH_META_KEY } from "./schema";

let dir: string;
let store: Store;

beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), "kivobot-search-"));
  store = openStore({ dataDir: dir });
  store.bots.insert(bot);
  store.bots.insert(otherBot);
});

afterEach(() => {
  store.close();
  rmSync(dir, { recursive: true, force: true });
});

const bot = examples.bot;
const otherBot = {
  ...examples.bot,
  id: "01KB0T000000000000RESEARCH",
  name: "Researcher",
  slug: "researcher",
  isPrimary: false,
};

const T0 = Date.parse("2026-11-20T09:00:00.000Z");
let serial = 0;

function itemId(): string {
  serial += 1;
  return `01K1TEM${String(serial).padStart(19, "0")}`;
}

function at(n: number): string {
  return new Date(T0 + n * 1000).toISOString();
}

function userMessage(text: string, n = serial, overrides: Partial<Item> = {}): Item {
  return {
    ...examples.items.user_message,
    id: itemId(),
    botId: bot.id,
    text,
    createdAt: at(n),
    updatedAt: at(n),
    ...overrides,
  } as Item;
}

function botMessage(text: string, n = serial, overrides: Partial<Item> = {}): Item {
  return {
    ...examples.items.bot_message,
    id: itemId(),
    botId: bot.id,
    text,
    streaming: false,
    createdAt: at(n),
    updatedAt: at(n),
    ...overrides,
  } as Item;
}

function find(text: string, options: { botId?: string; kind?: SearchKind } = {}): string[] {
  const match = matchExpression(text);
  if (match === null) return [];
  return store.search.query({ match, ...options }).rows.map((r) => r.itemId);
}

describe("keeping the index current", () => {
  test("a new message is found at once, and an edit replaces its words", () => {
    const item = botMessage("The deploy is done");
    store.items.insert(item);
    expect(find("deploy")).toEqual([item.id]);
    store.items.update({ ...item, text: "The release is done" } as Item);
    expect(find("deploy")).toEqual([]);
    expect(find("release")).toEqual([item.id]);
  });

  test("streaming text is found as it is saved", () => {
    const item = botMessage("Looking at the", 1, { streaming: true } as Partial<Item>);
    store.items.insert(item);
    store.items.update({ ...item, text: "Looking at the parser now" } as Item);
    expect(find("parser")).toEqual([item.id]);
  });

  test("clearing a chat removes its rows from the index", () => {
    const old = userMessage("Fix the login page", 1);
    const kept = userMessage("Fix the login button", 50);
    store.items.insert(old);
    store.items.insert(kept);
    store.items.deleteForBot(bot.id, at(10));
    expect(find("login")).toEqual([kept.id]);
  });

  test("deleting a bot removes its rows from the index", () => {
    store.items.insert(userMessage("Weekly report please"));
    store.items.insert(userMessage("Weekly report too", serial, { botId: otherBot.id }));
    store.bots.delete(otherBot.id);
    expect(find("weekly")).toHaveLength(1);
  });

  test("indexes tools, cards, helpers and file names, and leaves out helpers' own work", () => {
    const tool = {
      ...examples.items.tool_call,
      id: itemId(),
      title: "Run migrations",
      createdAt: at(1),
    };
    store.approvals.insert({
      ...examples.approval,
      title: "Delete the build folder",
      requestId: "r1",
      callId: null,
      decision: null,
      createdAt: at(2),
    });
    const approval = { ...examples.items.approval, id: itemId(), createdAt: at(2) };
    store.questions.insert({
      ...examples.question,
      questions: [{ id: "q1", text: "Which branch should I merge?", options: [], multi: false }],
      requestId: "r2",
      createdAt: at(3),
      answeredAt: null,
    });
    const question = { ...examples.items.question, id: itemId(), createdAt: at(3) };
    const helper = {
      ...examples.items.helper,
      id: itemId(),
      title: "Review the parser",
      resultPreview: "Found two edge cases",
      createdAt: at(4),
    };
    const withFile = userMessage("See attached", 5, {
      attachments: [{ ...examples.fileAttachment, name: "quarterly-numbers.xlsx" }],
    } as Partial<Item>);
    const helperOwn = botMessage("Migrations look fine", 6, { fromHelper: true });
    const reasoning = { ...examples.items.reasoning, id: itemId(), text: "migrations thinking" };
    for (const item of [tool, approval, question, helper, withFile, helperOwn, reasoning]) {
      store.items.insert(item as Item);
    }
    expect(find("migrations")).toEqual([tool.id]);
    expect(find("build folder")).toEqual([approval.id]);
    expect(find("branch")).toEqual([question.id]);
    expect(find("edge cases")).toEqual([helper.id]);
    expect(find("quarterly")).toEqual([withFile.id]);
    expect(find("quarterly", { kind: "files" })).toEqual([withFile.id]);
    expect(find("attached", { kind: "files" })).toEqual([]);
    expect(find("branch", { kind: "cards" })).toEqual([question.id]);
    expect(find("branch", { kind: "tools" })).toEqual([]);
  });
});

describe("query syntax", () => {
  test("plain words match the start of words, all of them", () => {
    const a = userMessage("Deployment finished on staging", 1);
    const b = userMessage("Staging is down", 2);
    store.items.insert(a);
    store.items.insert(b);
    expect(find("deploy")).toEqual([a.id]);
    expect(find("staging")).toEqual([b.id, a.id]);
    expect(find("staging deploy")).toEqual([a.id]);
  });

  test("quotes match a phrase, and -word leaves items out", () => {
    const a = botMessage("the tests pass now", 1);
    const b = botMessage("tests now pass, but one is flaky", 2);
    store.items.insert(a);
    store.items.insert(b);
    expect(find('"tests pass"')).toEqual([a.id]);
    expect(find("tests -flaky")).toEqual([a.id]);
    expect(find('pass -"tests pass"')).toEqual([b.id]);
  });

  test("operators and odd characters are plain text", () => {
    const a = userMessage("Use OR NOT AND carefully: a*b (c) {d} NEAR", 1);
    store.items.insert(a);
    for (const text of ["OR", "NOT", "carefully:", "a*b", "(c)", "{d}", "NEAR(", '"NOT AND']) {
      expect(find(text)).toEqual([a.id]);
    }
    expect(find("***")).toEqual([]);
  });

  test("accents and case do not matter", () => {
    const a = userMessage("Café menu", 1);
    store.items.insert(a);
    expect(find("cafe")).toEqual([a.id]);
    expect(find("CAFÉ")).toEqual([a.id]);
  });

  test("parseQuery and matchExpression", () => {
    expect(parseQuery('fix "login page" -flaky -"old build" "open')).toEqual({
      include: [
        { text: "fix", phrase: false },
        { text: "login page", phrase: true },
        { text: "open", phrase: true },
      ],
      exclude: [
        { text: "flaky", phrase: false },
        { text: "old build", phrase: true },
      ],
      ignored: 0,
    });
    expect(matchExpression("-only -left -out")).toBeNull();
    expect(matchExpression("   ")).toBeNull();
    // A quote left open runs to the end.
    expect(matchExpression('say "hi"" there')).toBe('("say"* "hi" "there")');
    expect(matchExpression("a -b")).toBe('("a"*) NOT "b"*');
    expect(matchExpression("a", "files")).toBe('files : (("a"*))');
    // A dash inside a word or alone is text.
    expect(parseQuery("re-run - x").include.map((t) => t.text)).toEqual(["re-run", "x"]);
  });

  test("control characters are spaces, never a query FTS5 refuses", () => {
    const a = userMessage("tab separated words", 1);
    store.items.insert(a);
    expect(find("tab\u0000separated")).toEqual([a.id]);
    expect(find("\u0001\u0002\u001f\u007f")).toEqual([]);
    expect(find('"tab\u0000sep')).toEqual([]);
    expect(parseQuery("a\u0000b").include.map((t) => t.text)).toEqual(["a", "b"]);
  });

  test("the first 12 words and phrases count, the rest are left out and counted", () => {
    const words = Array.from({ length: 20 }, (_, n) => `w${n}`);
    const parsed = parseQuery(`${words.join(" ")} -x "a b"`);
    expect(parsed.include.map((t) => t.text)).toEqual(words.slice(0, 12));
    expect(parsed.ignored).toBe(10);
    expect(parseQuery("a ".repeat(250)).include).toHaveLength(12);
    expect(parseQuery("-a b").exclude).toHaveLength(1);
  });

  test("a message holding the mark characters cannot fake a mark", () => {
    const a = botMessage("fake \u0001marked\u0002 text with deploy", 1);
    store.items.insert(a);
    const [hit] = store.search.query({ match: matchExpression("deploy") as string }).rows;
    expect(hit?.excerpt).toBe("fake marked text with deploy");
    expect(hit?.marks.map(([s, e]) => hit.excerpt.slice(s, e))).toEqual(["deploy"]);
  });
});

describe("filters, pages and excerpts", () => {
  test("by bot, kind and time", () => {
    const mine = userMessage("budget numbers", 10);
    const reply = botMessage("budget looks fine", 20);
    const other = userMessage("budget for research", 30, { botId: otherBot.id });
    for (const item of [mine, reply, other]) store.items.insert(item);
    const match = matchExpression("budget") as string;
    const ids = (q: Partial<Parameters<Store["search"]["query"]>[0]>) =>
      store.search.query({ match, ...q }).rows.map((r) => r.itemId);
    expect(ids({})).toEqual([other.id, reply.id, mine.id]);
    expect(ids({ botId: bot.id })).toEqual([reply.id, mine.id]);
    expect(ids({ kind: "mine" })).toEqual([other.id, mine.id]);
    expect(ids({ kind: "replies" })).toEqual([reply.id]);
    expect(ids({ from: T0 + 15_000 })).toEqual([other.id, reply.id]);
    expect(ids({ to: T0 + 20_000 })).toEqual([mine.id]);
    expect(ids({ hidden: [{ botId: bot.id, upTo: T0 + 15_000 }] })).toEqual([other.id, reply.id]);
  });

  test("50 a page, newest first, with a cursor", () => {
    for (let n = 0; n < 120; n++) store.items.insert(userMessage(`ticket ${n}`, n));
    const match = matchExpression("ticket") as string;
    const seen: string[] = [];
    let cursor: string | undefined;
    const sizes: number[] = [];
    for (;;) {
      const page = store.search.query({ match, ...(cursor ? { cursor } : {}) });
      sizes.push(page.rows.length);
      seen.push(...page.rows.map((r) => r.itemId));
      if (!page.nextCursor) break;
      cursor = page.nextCursor;
    }
    expect(sizes).toEqual([50, 50, 20]);
    expect(new Set(seen).size).toBe(120);
    const times = store.search.query({ match }).rows.map((r) => r.createdAt);
    expect([...times].sort((a, b) => b - a)).toEqual(times);
  });

  test("a hit carries a one-line excerpt with the matches marked", () => {
    const item = botMessage("First line\n\nThe migration ran. Every migration passed.", 1);
    store.items.insert(item);
    const [hit] = store.search.query({ match: matchExpression("migration") as string }).rows;
    expect(hit?.excerpt).toBe("First line The migration ran. Every migration passed.");
    const marked = hit?.marks.map(([s, e]) => hit.excerpt.slice(s, e));
    expect(marked).toEqual(["migration", "migration"]);
    expect(hit?.botId).toBe(bot.id);
    expect(hit?.kind).toBe("bot_message");
  });

  test("readSnippet keeps a long word inside the limit", () => {
    const long = "x".repeat(400);
    const { excerpt, marks } = readSnippet(`\u0001${long}\u0002 tail`);
    expect(excerpt.length).toBe(300);
    expect(excerpt.endsWith("…")).toBe(true);
    expect(marks).toEqual([[0, 299]]);
  });

  test("readSnippet never cuts an emoji in half", () => {
    const text = `${"x".repeat(298)}😀😀 tail`;
    const { excerpt } = readSnippet(text);
    expect(excerpt).toBe(`${"x".repeat(298)}…`);
    expect(excerpt.isWellFormed()).toBe(true);
    const fits = readSnippet(`${"x".repeat(297)}😀😀 tail`).excerpt;
    expect(fits).toBe(`${"x".repeat(297)}😀…`);
  });

  test("day buckets count the main chat's messages", () => {
    store.items.insert(userMessage("one", 0));
    store.items.insert(botMessage("two", 60));
    store.items.insert(botMessage("helper", 61, { fromHelper: true }));
    store.items.insert(userMessage("later", 3_600));
    const buckets = store.search.dayBuckets(bot.id);
    expect(buckets.map((b) => b.count)).toEqual([2, 1]);
    expect(buckets[0]?.firstAt).toBe(T0);
    expect(store.search.dayBuckets(bot.id, T0 + 60_000).map((b) => b.count)).toEqual([1]);
  });
});

describe("building the index for older rows", () => {
  /** Makes the database look like one written before T38, with `count` old messages. */
  function seedOld(count: number): void {
    store.close();
    const sqlite = openRaw();
    sqlite.run("BEGIN");
    for (const statement of SEARCH_DROP) sqlite.run(statement);
    sqlite.query("DELETE FROM meta WHERE key = ?").run(SEARCH_META_KEY);
    const insert = sqlite.query(
      "INSERT INTO items (id, bot_id, run_id, session_id, kind, data, streaming, from_helper, created_at, updated_at) VALUES (?, ?, NULL, NULL, ?, ?, 0, 0, ?, ?)",
    );
    const words = ["alpha", "bravo", "charlie", "delta", "echo", "foxtrot", "golf", "hotel"];
    for (let n = 0; n < count; n++) {
      const kind = n % 2 === 0 ? "user_message" : "bot_message";
      const text = `message ${n} about ${words[n % words.length]} and ${words[(n * 7) % words.length]}`;
      const data =
        kind === "user_message"
          ? JSON.stringify({ text, queued: false })
          : JSON.stringify({ text, streaming: false });
      insert.run(`01K1OLD${String(n).padStart(19, "0")}`, bot.id, kind, data, T0 + n, T0 + n);
    }
    sqlite.run("COMMIT");
    sqlite.close();
  }

  function openRaw(): Database {
    return new Database(join(dir, "kivobot.db"));
  }

  test("a store from before the index builds it in the background, with progress", () => {
    seedOld(10);
    store = openStore({ dataDir: dir });
    expect(store.search.progress()).toEqual({ done: 0, total: 10 });
    // New rows are found before the build reaches the old ones.
    const fresh = userMessage("alpha brand new", 99_999);
    store.items.insert(fresh);
    expect(find("brand")).toEqual([fresh.id]);
    expect(store.search.buildStep(4)).toEqual({ done: 4, total: 10 });
    expect(store.search.buildStep(4)).toEqual({ done: 8, total: 10 });
    expect(store.search.buildStep(4)).toBeNull();
    expect(store.search.progress()).toBeNull();
    expect(find("alpha")).toHaveLength(3);
  });

  test("an old row changed during the build is indexed once, with its new words", () => {
    seedOld(4);
    store = openStore({ dataDir: dir });
    const old = store.items.get("01K1OLD0000000000000000002");
    store.items.update({ ...(old as Item), text: "rewritten zulu" } as Item);
    while (store.search.buildStep(1) !== null) {}
    expect(find("zulu")).toEqual(["01K1OLD0000000000000000002"]);
    expect(find("message")).toHaveLength(3);
  });

  test("a lost trigger starts the index again", () => {
    store.items.insert(userMessage("kept words"));
    store.close();
    const raw = openRaw();
    raw.run("DROP TRIGGER items_search_update");
    raw.close();
    store = openStore({ dataDir: dir });
    expect(store.search.progress()).toEqual({ done: 0, total: 1 });
    while (store.search.buildStep() !== null) {}
    expect(find("kept")).toHaveLength(1);
  });

  test("50,000 old items are indexed in under 30 seconds", () => {
    seedOld(50_000);
    store = openStore({ dataDir: dir });
    expect(store.search.progress()?.total).toBe(50_000);
    const started = performance.now();
    let steps = 0;
    while (store.search.buildStep() !== null) steps++;
    const ms = performance.now() - started;
    console.log(`search index: 50,000 items in ${Math.round(ms)} ms, ${steps + 1} steps`);
    expect(ms).toBeLessThan(30_000);
    expect(find("foxtrot").length).toBeGreaterThan(0);
    const all = store.search.query({ match: matchExpression("message") as string, limit: 50 });
    expect(all.rows).toHaveLength(50);
    expect(all.nextCursor).not.toBeNull();
  }, 60_000);
});

describe("common words on a large chat history", () => {
  test("100,000 items, half of them 300-word replies: common words stay fast", () => {
    const sqlite = new Database(join(dir, "kivobot.db"));
    const common =
      "the of and to a in is it you that he was for on are with as his they be at one".split(" ");
    let seed = 7;
    const next = () => {
      seed = (seed * 48271) % 2147483647;
      return seed / 2147483647;
    };
    const pick = () =>
      next() < 0.5
        ? (common[Math.floor(next() * common.length)] as string)
        : `w${Math.floor(next() * 5000).toString(36)}x`;
    const words = (n: number) => Array.from({ length: n }, pick).join(" ");
    const insert = sqlite.query(
      "INSERT INTO items (id, bot_id, run_id, session_id, kind, data, streaming, from_helper, created_at, updated_at) VALUES (?, ?, NULL, NULL, ?, ?, 0, 0, ?, ?)",
    );
    const seeded = performance.now();
    sqlite.run("BEGIN");
    for (let n = 0; n < 100_000; n++) {
      const reply = n % 2 === 1;
      const data = reply
        ? JSON.stringify({ text: words(300), streaming: false })
        : JSON.stringify({ text: words(12), queued: false });
      const kind = reply ? "bot_message" : "user_message";
      insert.run(`01KBIG${String(n).padStart(20, "0")}`, bot.id, kind, data, T0 + n, T0 + n);
    }
    sqlite.run("COMMIT");
    sqlite.close();
    console.log(`search: seeded 100,000 items in ${Math.round(performance.now() - seeded)} ms`);

    const timed = (text: string, extra: { botId?: string; kind?: SearchKind } = {}) => {
      const match = matchExpression(text) as string;
      const started = performance.now();
      const { rows } = store.search.query({ match, ...extra });
      const ms = performance.now() - started;
      console.log(
        `search: ${JSON.stringify(text.slice(0, 40))} ${JSON.stringify(extra)} ${ms.toFixed(1)} ms, ${rows.length} hits`,
      );
      return { ms, rows };
    };
    const one = timed("a");
    expect(one.rows).toHaveLength(50);
    expect(one.ms).toBeLessThan(300);
    expect(timed("the of to").ms).toBeLessThan(300);
    // Every word of the cap, all common: bounded.
    expect(timed(common.slice(0, 12).join(" ")).ms).toBeLessThan(1_000);
    // A pasted run of "a": the cap keeps it to 12 terms.
    expect(timed("a ".repeat(250)).ms).toBeLessThan(1_000);
    // A filter that rejects every match reads them all once: still bounded.
    expect(timed("the", { botId: otherBot.id }).ms).toBeLessThan(1_000);
    expect(timed("the", { kind: "tools" }).ms).toBeLessThan(1_000);
  }, 180_000);
});
