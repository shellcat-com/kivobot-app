import { object } from "../schema";
import type { MacApp } from "../spec";
import { out, text } from "./fields";

export const messages: MacApp = {
  id: "messages",
  name: "Messages",
  bundle: "/System/Applications/Messages.app",
  statusScript: "messages/status.js",
  statusProblem: (result) =>
    result.accounts === 0 ? "Messages has no account that is on. Sign in to Messages first." : null,
  tools: [
    {
      name: "send_message",
      title: "Send a message",
      description:
        "Sends one message with Messages on this Mac, to a phone number, an email address, or a person's name as Messages shows it. KivoBot always asks the user before each send, and this cannot be set to Always allow. KivoBot cannot read Messages history or see replies.",
      effect: "change",
      alwaysAsk: true,
      input: object(
        {
          to: text("A phone number with its country code, an email address, or a name.", 200),
          text: text("The message.", 10_000),
        },
        ["to", "text"],
      ),
      output: object({ sent: out.boolean, to: out.string }, ["sent", "to"]),
      script: "messages/send_message.js",
    },
  ],
};
