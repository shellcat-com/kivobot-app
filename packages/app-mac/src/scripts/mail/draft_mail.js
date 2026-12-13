// Mail: prepares a message, opens it in a Mail window, and saves it to Drafts. Never sends.
// biome-ignore lint/correctness/noUnusedVariables: lib.js calls main().
function main(input) {
  const Mail = Application("Mail");
  const message = Mail.OutgoingMessage({
    subject: input.subject,
    content: input.body,
    visible: true,
  });
  Mail.outgoingMessages.push(message);
  for (const address of input.to) message.toRecipients.push(Mail.ToRecipient({ address }));
  for (const address of input.cc) message.ccRecipients.push(Mail.CcRecipient({ address }));
  message.save();
  return { saved: true, subject: input.subject, to: input.to, cc: input.cc };
}
