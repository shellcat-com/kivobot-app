// Search mail's script, run here against a fake Mail with a fake clock. The fake runner runs
// the real script text (lib.js, the input line, search_mail.js) in place of osascript, so
// these tests check the scan order and the stop rules without a real Mail.

import { describe, expect, test } from "bun:test";
import { mail } from "./apps";
import { MacAppProvider, scriptBody } from "./provider";
import type { ScriptRequest } from "./runner";
import { fakeRunner, printed } from "./testing";

interface FakeMessage {
  id: number;
  subject: string;
  sender: string;
  date: Date;
  read?: boolean;
  /** The Message-ID header. The same message in two mailboxes has the same one. */
  messageId?: string;
}

interface FakeBox {
  /** "On My Mac" for a local mailbox, which belongs to no account. */
  account: string;
  name: string;
  /** Newest first, as Mail lists them. */
  messages: FakeMessage[];
  inbox?: boolean;
  /** How long each bulk read of this mailbox takes on the fake clock. */
  readMs?: number;
  /** Every read fails with this Apple event error: -1728 for a folder, -1712 when busy. */
  failsWith?: number;
  /** New mail arrives between every two reads, so the lists never line up. */
  changing?: boolean;
}

interface FakeMail {
  boxes: FakeBox[];
  /** Mailboxes in the order they were read, one entry per bulk read. */
  reads: string[];
  /** `now` is the fake time. `tick` is added on every Date.now() call. */
  clock: { now: number; tick: number };
  /** Mail cannot list its On My Mac mailboxes. */
  localUnlisted?: boolean;
  /** Ids of the messages whose Message-ID was read. */
  messageIdReads: number[];
}

const LOCAL = "On My Mac";

function fakeMail(boxes: FakeBox[], extra: Partial<FakeMail> = {}): FakeMail {
  return { boxes, reads: [], clock: { now: 1_000_000, tick: 0 }, messageIdReads: [], ...extra };
}

/** A list Mail returns: call it for the items. `extra` adds calls such as `name()`. */
function elements<T>(items: T[], extra: Record<string, unknown> = {}) {
  const list = () => items;
  // A function's own `name` is read-only, so each extra is defined, not assigned.
  for (const [key, value] of Object.entries(extra)) {
    Object.defineProperty(list, key, { value, configurable: true });
  }
  return list;
}

function scriptingMail(fake: FakeMail) {
  const boxObject = (box: FakeBox) => {
    let reads = 0;
    const read = (field: keyof FakeMessage) => () => {
      fake.reads.push(`${box.account}/${box.name}`);
      fake.clock.now += box.readMs ?? 10;
      if (box.failsWith !== undefined) {
        throw Object.assign(new Error("Mail could not do that."), { errorNumber: box.failsWith });
      }
      reads++;
      const values = box.messages.map((m) => (field === "read" ? Boolean(m.read) : m[field]));
      return box.changing ? [...Array(reads).fill(values[0]), ...values] : values;
    };
    return {
      name: () => box.name,
      account: () => ({ name: () => box.account }),
      messages: {
        subject: read("subject"),
        sender: read("sender"),
        id: read("id"),
        dateReceived: read("date"),
        readStatus: read("read"),
        // One message at a time: only its Message-ID is read this way.
        ...box.messages.map((m) => ({
          messageId: () => {
            fake.messageIdReads.push(m.id);
            return m.messageId ?? "";
          },
        })),
      },
    };
  };
  const mailboxList = (own: FakeBox[]) =>
    elements(own.map(boxObject), {
      name: () => own.map((b) => b.name),
      whose: ({ name }: { name: string }) => own.filter((b) => b.name === name).map(boxObject),
    });
  const accountNames = [...new Set(fake.boxes.map((b) => b.account))].filter((a) => a !== LOCAL);
  const accounts = accountNames.map((account) => ({
    name: () => account,
    mailboxes: mailboxList(fake.boxes.filter((b) => b.account === account)),
  }));
  const local = fake.boxes.filter((b) => b.account === LOCAL);
  const unlisted = Object.assign(
    () => {
      throw new Error("Mail could not list them.");
    },
    { whose: () => [] },
  );
  return {
    accounts: elements(accounts),
    inbox: { mailboxes: elements(fake.boxes.filter((b) => b.inbox).map(boxObject)) },
    mailboxes: fake.localUnlisted ? unlisted : mailboxList(local),
  };
}

/** Runs the script text the way osascript would, with the fake Mail and the fake clock. */
function runScript(fake: FakeMail, request: ScriptRequest) {
  const app = scriptingMail(fake);
  const Application = (name: string) => {
    if (name !== "Mail") throw new Error(`unexpected app ${name}`);
    return app;
  };
  const FakeDate = {
    now: () => {
      fake.clock.now += fake.clock.tick;
      return fake.clock.now;
    },
  };
  const run = new Function("Application", "Date", `${request.source}\nreturn run();`);
  return printed(JSON.parse(run(Application, FakeDate) as string));
}

async function search(fake: FakeMail, args: Record<string, unknown>) {
  const runner = fakeRunner((request) => runScript(fake, request));
  const provider = new MacAppProvider(mail, {
    runner,
    platform: "darwin",
    appExists: () => true,
  });
  const result = await provider.callTool("search_mail", args);
  expect(result.isError).toBe(false);
  return result.structuredContent as {
    messages: { id: number; account: string; mailbox: string; subject: string; date: string }[];
    more: boolean;
    complete: boolean;
    note: string | null;
  };
}

const day = (n: number) => new Date(2026, 10, n, 9, 0, 0);

function messages(
  count: number,
  subject: (i: number) => string,
  firstId = 1,
  newest = day(20),
): FakeMessage[] {
  return Array.from({ length: count }, (_, i) => ({
    id: firstId + i,
    subject: subject(i),
    sender: "Someone <someone@example.com>",
    date: new Date(newest.getTime() - i * 60_000),
  }));
}

const TAIL = "Use more exact words, or name a mailbox.";

describe("search_mail script", () => {
  test("matches subject or sender in any case, newest first, inboxes before other mailboxes", async () => {
    const fake = fakeMail([
      {
        account: "Work",
        name: "Archive",
        messages: [
          { id: 7, subject: "Old invoice", sender: "a@example.com", date: day(2) },
          { id: 8, subject: "Lunch", sender: "b@example.com", date: day(1) },
        ],
      },
      {
        account: "Work",
        name: "INBOX",
        inbox: true,
        messages: [
          { id: 3, subject: "Hello", sender: "Billing <INVOICES@example.com>", date: day(21) },
          { id: 2, subject: "INVOICE 112", sender: "x@example.com", date: day(20), read: true },
          { id: 1, subject: "Other", sender: "y@example.com", date: day(19) },
        ],
      },
      {
        account: "Home",
        name: "INBOX",
        inbox: true,
        messages: [
          { id: 50, subject: "invoice for the flat", sender: "z@example.com", date: day(22) },
        ],
      },
    ]);
    const found = await search(fake, { query: "Invoice" });
    expect(found.messages.map((m) => [m.id, m.account, m.mailbox])).toEqual([
      [50, "Home", "INBOX"],
      [3, "Work", "INBOX"],
      [2, "Work", "INBOX"],
      [7, "Work", "Archive"],
    ]);
    expect(found.messages[0]?.date).toStartWith("2026-11-22T09:00:00");
    expect(found.complete).toBe(true);
    expect(found.note).toBeNull();
    expect(found.more).toBe(false);
    // Both inboxes are read before the archive.
    const firstArchiveRead = fake.reads.indexOf("Work/Archive");
    expect(fake.reads.lastIndexOf("Work/INBOX")).toBeLessThan(firstArchiveRead);
    expect(fake.reads.lastIndexOf("Home/INBOX")).toBeLessThan(firstArchiveRead);
  });

  test("returns the newest `limit` and says there are more", async () => {
    const fake = fakeMail([
      { account: "Work", name: "INBOX", inbox: true, messages: messages(30, () => "invoice") },
    ]);
    const found = await search(fake, { query: "invoice", limit: 5 });
    expect(found.messages.map((m) => m.id)).toEqual([1, 2, 3, 4, 5]);
    expect(found.more).toBe(true);
    expect(found.complete).toBe(true);
  });

  test("caps each mailbox at 200, so newer mail in a later inbox still comes first", async () => {
    const fake = fakeMail([
      {
        account: "Work",
        name: "INBOX",
        inbox: true,
        messages: messages(300, () => "invoice", 1, day(10)),
      },
      {
        account: "Home",
        name: "INBOX",
        inbox: true,
        messages: messages(3, () => "invoice", 500, day(20)),
      },
      { account: "Work", name: "Archive", messages: messages(2, () => "invoice", 900, day(5)) },
    ]);
    const found = await search(fake, { query: "invoice", limit: 5 });
    expect(found.messages.map((m) => m.id)).toEqual([500, 501, 502, 1, 2]);
    expect(fake.reads).toContain("Work/Archive");
    expect(found.more).toBe(true);
    expect(found.complete).toBe(false);
    expect(found.note).toBe(
      `The search was cut short: 1 mailbox had more than 200 matches, so older messages there were not searched. ${TAIL}`,
    );
  });

  test("keeps the newest 200 of all matches without calling the search incomplete", async () => {
    const fake = fakeMail([
      {
        account: "Work",
        name: "INBOX",
        inbox: true,
        messages: messages(150, () => "invoice", 1, day(10)),
      },
      {
        account: "Home",
        name: "INBOX",
        inbox: true,
        messages: messages(150, () => "invoice", 1000, day(20)),
      },
    ]);
    const found = await search(fake, { query: "invoice", limit: 50 });
    expect(found.messages).toHaveLength(50);
    expect(found.messages[0]?.id).toBe(1000);
    expect(found.more).toBe(true);
    expect(found.complete).toBe(true);
    expect(found.note).toBeNull();
  });

  test("stops after 15 seconds and returns what it found so far", async () => {
    const fake = fakeMail([
      {
        account: "Work",
        name: "INBOX",
        inbox: true,
        readMs: 2_000,
        messages: messages(10, (i) => (i === 3 ? "invoice" : "hello")),
      },
      {
        account: "Work",
        name: "Archive",
        readMs: 2_000,
        messages: messages(10, (i) => (i === 0 ? "invoice" : "hello"), 100),
      },
      {
        account: "Work",
        name: "Sent",
        readMs: 2_000,
        messages: messages(10, () => "invoice", 200),
      },
    ]);
    // A mailbox with a match takes five reads of 2 seconds: 10 seconds, then 20 seconds.
    const found = await search(fake, { query: "invoice" });
    expect(found.messages.map((m) => m.id)).toEqual([100, 4]);
    expect(found.complete).toBe(false);
    expect(found.note).toBe(
      `The search was cut short: it stopped after 15 seconds, so some mailboxes or older messages were not searched. ${TAIL}`,
    );
    expect(fake.reads).not.toContain("Work/Sent");
  });

  test("looks at the clock inside a long mailbox too", async () => {
    const fake = fakeMail(
      [
        {
          account: "Work",
          name: "INBOX",
          inbox: true,
          readMs: 7_000,
          messages: messages(3_000, (i) => (i === 100 || i === 2_000 ? "invoice" : "hello")),
        },
      ],
      { clock: { now: 1_000_000, tick: 1_000 } },
    );
    // Subjects and senders take 14 seconds; the check at message 500 finds the time is up.
    const found = await search(fake, { query: "invoice" });
    expect(found.messages.map((m) => m.id)).toEqual([101]);
    expect(found.complete).toBe(false);
    expect(found.note).toContain("it stopped after 15 seconds");
  });

  test("a busy mailbox or one that keeps changing is counted, and the search is incomplete", async () => {
    const fake = fakeMail([
      { account: "Work", name: "INBOX", inbox: true, messages: messages(2, () => "invoice") },
      { account: "Work", name: "Busy", failsWith: -1712, messages: messages(1, () => "x", 50) },
      {
        account: "Work",
        name: "Moving",
        changing: true,
        messages: messages(2, () => "invoice", 70),
      },
    ]);
    const found = await search(fake, { query: "invoice" });
    expect(found.messages.map((m) => m.id)).toEqual([1, 2]);
    expect(found.complete).toBe(false);
    expect(found.note).toBe(`The search was cut short: 2 mailboxes could not be read. ${TAIL}`);
  });

  test("a folder Mail cannot read (-1728) is not a missed mailbox", async () => {
    const fake = fakeMail([
      { account: "Work", name: "INBOX", inbox: true, messages: messages(2, () => "hello") },
      { account: "Work", name: "[Gmail]", failsWith: -1728, messages: [] },
      { account: "Work", name: "Archive", messages: messages(1, () => "invoice", 10) },
    ]);
    const found = await search(fake, { query: "invoice" });
    expect(found.messages.map((m) => m.id)).toEqual([10]);
    expect(found.complete).toBe(true);
    const nothing = await search(fake, { query: "no-such-words" });
    expect(nothing.messages).toEqual([]);
    expect(nothing.complete).toBe(true);
  });

  test("the same message in the inbox and in All Mail is listed once, from the inbox", async () => {
    const same = { subject: "Invoice", sender: "a@example.com", date: day(20) };
    const fake = fakeMail([
      {
        account: "Gmail",
        name: "INBOX",
        inbox: true,
        messages: [{ id: 1, messageId: "<m1@example.com>", ...same }],
      },
      {
        account: "Gmail",
        name: "All Mail",
        messages: [
          { id: 9, messageId: "<m1@example.com>", ...same },
          { id: 8, messageId: "<m2@example.com>", ...same, date: day(19) },
          // Same date, sender, and subject as m3 below, but another message.
          { id: 7, messageId: "<m3@example.com>", ...same, date: day(18) },
        ],
      },
      {
        account: "Gmail",
        name: "Sent",
        messages: [{ id: 30, messageId: "<m4@example.com>", ...same, date: day(18) }],
      },
    ]);
    const found = await search(fake, { query: "invoice" });
    expect(found.messages.map((m) => [m.id, m.mailbox])).toEqual([
      [1, "INBOX"],
      [8, "All Mail"],
      [7, "All Mail"],
      [30, "Sent"],
    ]);
    // Message-IDs are read only for hits that look alike, one message at a time.
    expect(fake.messageIdReads.sort((a, b) => a - b)).toEqual([1, 7, 9, 30]);

    // Past the page that is returned, a lookalike is a copy and nothing more is read.
    const page = fakeMail(fake.boxes);
    const one = await search(page, { query: "invoice", limit: 1 });
    expect(one.messages.map((m) => m.id)).toEqual([1]);
    expect(page.messageIdReads).toEqual([]);
  });

  test("matches text written in another Unicode form (NFC)", async () => {
    const fake = fakeMail([
      {
        account: "Work",
        name: "INBOX",
        inbox: true,
        messages: [{ id: 1, subject: "Café menu", sender: "a@example.com", date: day(20) }],
      },
    ]);
    const found = await search(fake, { query: "café" });
    expect(found.messages.map((m) => m.id)).toEqual([1]);
  });

  test("searches the On My Mac mailboxes last, or says it could not list them", async () => {
    const boxes: FakeBox[] = [
      { account: "Work", name: "INBOX", inbox: true, messages: messages(1, () => "invoice") },
      { account: LOCAL, name: "Old", messages: messages(1, () => "invoice", 40, day(1)) },
    ];
    const fake = fakeMail(boxes);
    const found = await search(fake, { query: "invoice" });
    expect(found.messages.map((m) => [m.id, m.account, m.mailbox])).toEqual([
      [1, "Work", "INBOX"],
      [40, LOCAL, "Old"],
    ]);
    expect(fake.reads.indexOf(`${LOCAL}/Old`)).toBeGreaterThan(fake.reads.indexOf("Work/INBOX"));
    expect(found.complete).toBe(true);

    const unlisted = await search(fakeMail(boxes, { localUnlisted: true }), { query: "invoice" });
    expect(unlisted.messages.map((m) => m.id)).toEqual([1]);
    expect(unlisted.complete).toBe(false);
    expect(unlisted.note).toBe(
      `The search was cut short: the On My Mac mailboxes could not be listed. ${TAIL}`,
    );
  });

  test("with a mailbox name, searches only the mailboxes with that name", async () => {
    const fake = fakeMail([
      { account: "Work", name: "INBOX", inbox: true, messages: messages(3, () => "invoice") },
      { account: "Work", name: "Archive", messages: messages(2, () => "invoice", 10) },
      { account: "Home", name: "Archive", messages: messages(1, () => "invoice", 20) },
    ]);
    const found = await search(fake, { query: "invoice", mailbox: "Archive" });
    expect(found.messages.map((m) => [m.id, m.account, m.mailbox])).toEqual([
      [10, "Work", "Archive"],
      [20, "Home", "Archive"],
      [11, "Work", "Archive"],
    ]);
    expect(fake.reads).not.toContain("Work/INBOX");
  });

  test("a mailbox name that matches nothing is a problem the bot can read", async () => {
    const fake = fakeMail([{ account: "Work", name: "INBOX", inbox: true, messages: [] }]);
    const runner = fakeRunner((request) => runScript(fake, request));
    const provider = new MacAppProvider(mail, {
      runner,
      platform: "darwin",
      appExists: () => true,
    });
    const result = await provider.callTool("search_mail", { query: "x", mailbox: "Nope" });
    expect(result.isError).toBe(true);
    expect(result.text).toBe("No mailbox in Mail has that name.");
  });

  test("never uses Mail's slow whose filter on messages", () => {
    expect(scriptBody("mail/search_mail.js")).not.toMatch(/messages\.whose/);
  });
});
