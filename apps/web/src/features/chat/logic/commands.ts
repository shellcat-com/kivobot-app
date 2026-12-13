// Slash commands the message box handles itself. Anything else is sent as written, so
// "/mock tools" still reaches the engine.

export type SlashCommand = "new" | "stop";

export function parseCommand(text: string): SlashCommand | null {
  const word = text.trim().toLowerCase();
  if (word === "/new") return "new";
  if (word === "/stop") return "stop";
  return null;
}
