/** Finds `/mock <name> [args...]` anywhere in a message. */
export function parseMockCommand(text: string): { name: string; args: string[] } | null {
  const match = /(?:^|\s)\/mock(?:\s+([A-Za-z][\w-]*)((?:[ \t]+\S+)*))?/.exec(text);
  if (!match) return null;
  const name = (match[1] ?? "help").toLowerCase();
  const args = (match[2] ?? "").trim().split(/\s+/).filter(Boolean);
  return { name, args };
}
