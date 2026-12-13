// Live check only: finds up to one message of each kind for Read mail to read. Reads only.
//   content   Mail's content has text
//   source    Mail's content is blank, and the raw message has a body
//   headers   Mail holds only the headers
// Looks at the three newest messages of each mailbox.
// biome-ignore lint/correctness/noUnusedVariables: lib.js calls main().
function main(_input) {
  const Mail = Application("Mail");
  const found = {};
  for (const account of Mail.accounts()) {
    const accountName = text(account.name());
    for (const mailbox of account.mailboxes()) {
      const count = attempt(() => mailbox.messages.length, 0);
      for (let i = 0; i < Math.min(3, count); i++) {
        const message = mailbox.messages[i];
        const content = text(attempt(() => message.content(), ""));
        let kind = "content";
        if (content.replace(/[\s￼]/g, "") === "") {
          const source = text(attempt(() => message.source(), ""));
          const split = /\r?\n\r?\n/.exec(source);
          const hasBody = split !== null && source.slice(split.index).trim() !== "";
          kind = hasBody ? "source" : "headers";
        }
        if (found[kind]) continue;
        found[kind] = {
          id: message.id(),
          account: accountName,
          mailbox: text(mailbox.name()),
        };
      }
    }
  }
  return { samples: found };
}
