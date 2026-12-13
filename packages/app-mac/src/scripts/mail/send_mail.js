// Mail: sends a message from the default account. KivoBot always asks the user first.
// biome-ignore lint/correctness/noUnusedVariables: lib.js calls main().
function main(input) {
  const Mail = Application("Mail");
  const message = Mail.OutgoingMessage({
    subject: input.subject,
    content: input.body,
    visible: false,
  });
  Mail.outgoingMessages.push(message);
  for (const address of input.to) message.toRecipients.push(Mail.ToRecipient({ address }));
  for (const address of input.cc) message.ccRecipients.push(Mail.CcRecipient({ address }));
  for (const address of input.bcc) message.bccRecipients.push(Mail.BccRecipient({ address }));
  if (!message.send()) problem("Mail did not send the message. Check Mail's Outbox.");
  return { sent: true, subject: input.subject, to: input.to, cc: input.cc, bcc: input.bcc };
}
