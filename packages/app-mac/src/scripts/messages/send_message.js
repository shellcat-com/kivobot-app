// Messages: sends one message to a phone number, an email address, or a person named in
// Messages. KivoBot always asks the user first. It cannot read Messages history.
// biome-ignore lint/correctness/noUnusedVariables: lib.js calls main().
function main(input) {
  const Messages = Application("Messages");
  const accounts = Messages.accounts().filter((a) => attempt(() => a.enabled(), false));
  if (accounts.length === 0)
    problem("Messages has no account that is on. Sign in to Messages first.");
  const to = input.to.trim();
  const isEmail = /^[^\s@]+@[^\s@]+$/.test(to);
  const isPhone = /^\+?[\d\s().-]{3,}$/.test(to) && /\d{3,}/.test(to.replace(/\D/g, ""));
  let target;
  let handle;
  if (isEmail || isPhone) {
    handle = isPhone ? to.replace(/[\s().-]/g, "") : to;
    const account = accounts.find((a) => text(a.serviceType()) === "iMessage") || accounts[0];
    target = account.participants.byName(handle);
  } else {
    const found = [];
    for (const account of accounts) {
      const matches = account.participants.whose({
        _or: [{ name: to }, { fullName: to }],
      });
      const handles = matches.handle();
      for (let i = 0; i < handles.length; i++) {
        if (!found.some((f) => f.handle === handles[i])) {
          found.push({ handle: text(handles[i]), participant: matches[i] });
        }
      }
    }
    if (found.length === 0) {
      problem(
        "No one with that name is in Messages. Give a phone number or an email address. " +
          "The Contacts tool can find it.",
      );
    }
    if (found.length > 1) {
      problem(
        `More than one person matches that name: ${found.map((f) => f.handle).join(", ")}. ` +
          "Give the phone number or email address to use.",
      );
    }
    handle = found[0].handle;
    target = found[0].participant;
  }
  Messages.send(input.text, { to: target });
  return { sent: true, to: handle };
}
