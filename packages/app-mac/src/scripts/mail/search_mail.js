// Mail: finds messages whose subject or sender contains the query, newest first. Reads only.
// Each mailbox is read in bulk, one Apple event per field, and matched here. Mail's own
// filter (`whose`) took 47 seconds on a 5,000-message inbox; the bulk reads took 0.2 seconds.
//
// Order: every account's inbox, then the accounts' other mailboxes, then the On My Mac
// mailboxes. Each mailbox is read from its newest message and keeps at most
// MAX_PER_MAILBOX matches, so one busy inbox cannot crowd out newer mail in another. All
// matches are then sorted newest first, the same message in two mailboxes (Gmail's All Mail)
// is kept once, and the newest MAX_MATCHES are kept. The search stops after TIME_BUDGET_MS.
// `complete` is false, and `note` says what was left out, when the time ran out, a mailbox
// reached its cap, or a mailbox could not be read.

const MAX_MATCHES = 200;
const MAX_PER_MAILBOX = 200;
const TIME_BUDGET_MS = 15000;
/** How often the match loop looks at the clock, in messages. */
const CLOCK_EVERY = 500;
/** Mail's "Can't get object": a folder that only holds other mailboxes. Not a missed mailbox. */
const NO_SUCH_OBJECT = -1728;
const LOCAL_ACCOUNT = "On My Mac";

// biome-ignore lint/correctness/noUnusedVariables: lib.js calls main().
function main(input) {
  const started = Date.now();
  const late = () => Date.now() - started >= TIME_BUDGET_MS;
  const Mail = Application("Mail");
  const listing = input.mailbox
    ? { boxes: namedMailboxes(Mail, input.mailbox), localUnlisted: false }
    : inboxesFirst(Mail);
  const boxes = listing.boxes;
  if (input.mailbox && boxes.length === 0) problem("No mailbox in Mail has that name.");
  const query = fold(input.query);
  const hits = [];
  const left = { time: false, capped: 0, skipped: 0, localUnlisted: listing.localUnlisted };
  for (const box of boxes) {
    if (late()) {
      left.time = true;
      break;
    }
    let scan;
    try {
      scan = scanMailbox(box, query, late);
    } catch (error) {
      if (!error || error.errorNumber !== NO_SUCH_OBJECT) left.skipped++;
      continue;
    }
    if (scan.changed) left.skipped++;
    if (scan.capped) left.capped++;
    for (const hit of scan.hits) {
      // Ties in date keep the scan order, so the inbox copy of a message wins over All Mail.
      hit.order = hits.length;
      hits.push(hit);
    }
    if (scan.late) {
      left.time = true;
      break;
    }
  }
  const sorted = newestFirstOnce(hits, input.limit, late);
  const kept = sorted.slice(0, MAX_MATCHES);
  const messages = kept.slice(0, input.limit).map((hit) => ({
    id: hit.id,
    account: hit.account,
    mailbox: hit.mailbox,
    subject: hit.subject,
    from: hit.from,
    date: iso(hit.date),
    read: hit.read,
  }));
  const note = cutShortNote(left);
  return {
    messages,
    more: sorted.length > messages.length,
    complete: note === null,
    note,
  };
}

/** Text for matching: Unicode NFC, lower case. */
function fold(value) {
  const t = text(value);
  return (typeof t.normalize === "function" ? t.normalize("NFC") : t).toLowerCase();
}

/**
 * Newest first, each message once. A hit with the same date, sender, and subject as one
 * already kept is a copy, such as Gmail's All Mail copy of an inbox message. Within the
 * page that is returned, and while time is left, the Message-ID header decides instead: only
 * the same Message-ID is the same message. Message-IDs are read one message at a time and
 * only then, because Mail is slow to give them: 6.4 seconds for 5,261 messages read in bulk
 * on the owner's Mac, and a broad search that read them for every lookalike took 47 seconds.
 */
function newestFirstOnce(hits, limit, late) {
  const sorted = hits.slice().sort((a, b) => time(b.date) - time(a.date) || a.order - b.order);
  const keptByLook = new Map();
  const out = [];
  for (const hit of sorted) {
    const look = `${time(hit.date)}\n${hit.from}\n${hit.subject}`;
    const kept = keptByLook.get(look);
    if (!kept) {
      keptByLook.set(look, [hit]);
      out.push(hit);
      continue;
    }
    if (out.length >= limit || late()) continue;
    // A copy only when both Message-IDs could be read and are the same. Without them, both
    // are shown rather than hiding a message.
    const id = messageIdOf(hit);
    const copy = kept.some((other) => id !== "" && messageIdOf(other) === id);
    if (!copy) {
      kept.push(hit);
      out.push(hit);
    }
  }
  return out;
}

function messageIdOf(hit) {
  if (hit.messageId === undefined) {
    hit.messageId = attempt(() => text(hit.box.mailbox.messages[hit.index].messageId()).trim(), "");
  }
  return hit.messageId;
}

function time(date) {
  return date && typeof date.getTime === "function" ? date.getTime() : 0;
}

/** What the search left out, for the bot. Null when it searched everything. */
function cutShortNote(left) {
  const parts = [];
  if (left.time) {
    parts.push(
      `it stopped after ${TIME_BUDGET_MS / 1000} seconds, so some mailboxes or older messages were not searched`,
    );
  }
  if (left.capped > 0) {
    parts.push(
      `${count(left.capped, "mailbox", "mailboxes")} had more than ${MAX_PER_MAILBOX} matches, so older messages there were not searched`,
    );
  }
  if (left.skipped > 0) {
    parts.push(`${count(left.skipped, "mailbox", "mailboxes")} could not be read`);
  }
  if (left.localUnlisted) parts.push(`the ${LOCAL_ACCOUNT} mailboxes could not be listed`);
  if (parts.length === 0) return null;
  return `The search was cut short: ${parts.join("; ")}. Use more exact words, or name a mailbox.`;
}

function count(n, one, many) {
  return `${n} ${n === 1 ? one : many}`;
}

/** Every account's inbox, then every other mailbox of every account, then On My Mac. */
function inboxesFirst(Mail) {
  const boxes = [];
  const inboxes = new Set();
  for (const mailbox of attempt(() => Mail.inbox.mailboxes(), [])) {
    const account = attempt(() => text(mailbox.account().name()), "");
    const name = attempt(() => text(mailbox.name()), "");
    inboxes.add(`${account}\n${name}`);
    boxes.push({ mailbox, account, name });
  }
  for (const account of Mail.accounts()) {
    const accountName = attempt(() => text(account.name()), "");
    const mailboxes = attempt(() => account.mailboxes(), []);
    const names = attempt(() => account.mailboxes.name(), []);
    for (let i = 0; i < mailboxes.length; i++) {
      const name = text(names[i]);
      if (inboxes.has(`${accountName}\n${name}`)) continue;
      boxes.push({ mailbox: mailboxes[i], account: accountName, name });
    }
  }
  // The On My Mac mailboxes belong to no account. Mail lists them as its own mailboxes.
  let local = null;
  try {
    local = { mailboxes: Mail.mailboxes(), names: Mail.mailboxes.name() };
  } catch (_error) {
    return { boxes, localUnlisted: true };
  }
  for (let i = 0; i < local.mailboxes.length; i++) {
    boxes.push({ mailbox: local.mailboxes[i], account: LOCAL_ACCOUNT, name: text(local.names[i]) });
  }
  return { boxes, localUnlisted: false };
}

/** The mailboxes with this name, in every account and On My Mac. */
function namedMailboxes(Mail, name) {
  const boxes = [];
  for (const account of Mail.accounts()) {
    const accountName = attempt(() => text(account.name()), "");
    const matches = account.mailboxes.whose({ name });
    for (let i = 0; i < matches.length; i++) {
      boxes.push({ mailbox: matches[i], account: accountName, name });
    }
  }
  const local = attempt(() => Mail.mailboxes.whose({ name }), []);
  for (let i = 0; i < local.length; i++) {
    boxes.push({ mailbox: local[i], account: LOCAL_ACCOUNT, name });
  }
  return boxes;
}

/**
 * Reads one mailbox's subjects and senders, newest first, and keeps up to MAX_PER_MAILBOX
 * matches. Then reads the ids, dates, and read marks. If the mailbox changed
 * between the reads (new mail moves every message down one place), it reads it once more;
 * if it changed again, it reports `changed` and no hits. Throws when Mail cannot read it.
 */
function scanMailbox(box, query, late) {
  for (let round = 0; round < 2; round++) {
    const messages = box.mailbox.messages;
    const subjects = messages.subject();
    const senders = messages.sender();
    const found = [];
    let capped = false;
    let outOfTime = false;
    for (let i = 0; i < subjects.length; i++) {
      if (i > 0 && i % CLOCK_EVERY === 0 && late()) {
        outOfTime = true;
        break;
      }
      const subject = text(subjects[i]);
      const from = text(senders[i]);
      if (fold(subject).includes(query) || fold(from).includes(query)) {
        if (found.length === MAX_PER_MAILBOX) {
          capped = true;
          break;
        }
        found.push({ index: i, subject, from });
      }
    }
    if (found.length === 0) return { hits: [], capped, changed: false, late: outOfTime || late() };
    const ids = messages.id();
    const dates = messages.dateReceived();
    const read = messages.readStatus();
    const n = subjects.length;
    if (senders.length !== n || ids.length !== n || dates.length !== n || read.length !== n) {
      continue;
    }
    const hits = found.map((f) => ({
      box,
      index: f.index,
      id: ids[f.index],
      account: box.account,
      mailbox: box.name,
      subject: f.subject,
      from: f.from,
      date: dates[f.index] || null,
      read: Boolean(read[f.index]),
    }));
    return { hits, capped, changed: false, late: outOfTime || late() };
  }
  return { hits: [], capped: false, changed: true, late: late() };
}
