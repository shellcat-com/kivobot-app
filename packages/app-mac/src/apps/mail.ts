import { object } from "../schema";
import { type MacApp, SLOW_APP_CALL_TIMEOUT_MS } from "../spec";
import { addresses, limit, optionalText, out, text } from "./fields";

const message = object(
  {
    id: out.integer,
    account: out.string,
    mailbox: out.string,
    subject: out.string,
    from: out.string,
    date: out.stringOrNull,
    read: out.boolean,
  },
  ["id", "account", "mailbox", "subject", "from", "date", "read"],
);

export const mail: MacApp = {
  id: "mail",
  name: "Mail",
  bundle: "/System/Applications/Mail.app",
  statusScript: "mail/status.js",
  statusProblem: (result) =>
    result.accounts === 0 ? "Mail has no account. Add one in Mail first." : null,
  slowNote: "Mail can be slow with a large mailbox.",
  callTimeoutMs: SLOW_APP_CALL_TIMEOUT_MS,
  tools: [
    {
      name: "search_mail",
      title: "Search mail",
      description:
        "Finds messages in Mail on this Mac whose subject or sender contains the query, newest first. Searches every account's inbox first, then the other mailboxes and the On My Mac mailboxes, or only the mailboxes with the name you give. Reads at most 200 matches from each mailbox and stops after 15 seconds. When a mailbox had more matches, the time ran out, or a mailbox could not be read, complete is false and note says what was not searched. Returns the id, account, and mailbox that Read mail needs.",
      effect: "read",
      input: object(
        {
          query: text("Words in the subject, or the sender's name or address.", 200),
          mailbox: text(
            "A mailbox name, such as Archive. Leave out to search the inboxes, then the other mailboxes.",
            200,
          ),
          limit: limit(20, 50),
        },
        ["query"],
      ),
      output: object(
        {
          messages: out.list(message),
          more: out.boolean,
          complete: out.boolean,
          note: out.stringOrNull,
        },
        ["messages", "more", "complete", "note"],
      ),
      script: "mail/search_mail.js",
    },
    {
      name: "read_mail",
      title: "Read mail",
      description:
        "Reads one message in Mail on this Mac as plain text. Takes the id, account, and mailbox from Search mail. Text over 50,000 characters is cut. An HTML-only message comes back as plain text. When text is empty, note says why, such as Mail not having downloaded the message yet.",
      effect: "read",
      input: object(
        {
          id: { type: "integer", description: "The message's id, from Search mail.", minimum: 0 },
          account: text("The account's name, from Search mail.", 200),
          mailbox: text("The mailbox's name, from Search mail.", 200),
        },
        ["id", "account", "mailbox"],
      ),
      output: object(
        {
          id: out.integer,
          account: out.string,
          mailbox: out.string,
          subject: out.string,
          from: out.string,
          to: out.strings,
          cc: out.strings,
          date: out.stringOrNull,
          text: out.string,
          truncated: out.boolean,
          note: out.stringOrNull,
        },
        [
          "id",
          "account",
          "mailbox",
          "subject",
          "from",
          "to",
          "cc",
          "date",
          "text",
          "truncated",
          "note",
        ],
      ),
      script: "mail/read_mail.js",
    },
    {
      name: "draft_mail",
      title: "Prepare a draft",
      description:
        "Prepares a message in Mail on this Mac, opens it in a Mail window, and saves it to Drafts. It does not send. The user can check it and send it from Mail.",
      effect: "change",
      input: object(
        {
          to: addresses("Who it goes to.", 1),
          cc: addresses("Who gets a copy.", 0),
          subject: optionalText("The subject.", 500),
          body: optionalText("The message, as plain text.", 100_000),
        },
        ["to", "subject", "body"],
      ),
      output: object(
        { saved: out.boolean, subject: out.string, to: out.strings, cc: out.strings },
        ["saved", "subject", "to", "cc"],
      ),
      script: "mail/draft_mail.js",
    },
    {
      name: "send_mail",
      title: "Send mail",
      description:
        "Sends a message from Mail on this Mac, from the default account. KivoBot always asks the user before each send, and this cannot be set to Always allow.",
      effect: "change",
      alwaysAsk: true,
      input: object(
        {
          to: addresses("Who it goes to.", 1),
          cc: addresses("Who gets a copy.", 0),
          bcc: addresses("Who gets a hidden copy.", 0),
          subject: optionalText("The subject.", 500),
          body: optionalText("The message, as plain text.", 100_000),
        },
        ["to", "subject", "body"],
      ),
      output: object(
        {
          sent: out.boolean,
          subject: out.string,
          to: out.strings,
          cc: out.strings,
          bcc: out.strings,
        },
        ["sent", "subject", "to", "cc", "bcc"],
      ),
      script: "mail/send_mail.js",
    },
  ],
};
