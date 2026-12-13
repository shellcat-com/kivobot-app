import type { Item, ItemBase, NoteKind } from "@kivobot/contracts";
import { newId } from "../ids";

type Kind = Item["kind"];
type Fields<K extends Kind> = Omit<Extract<Item, { kind: K }>, keyof ItemBase | "kind">;

export interface ItemOwner {
  botId: string;
  runId: string | null;
  sessionId: string | null;
  fromHelper?: boolean;
  /** M2, T41. The group chat the item goes in. */
  groupId?: string | null;
}

/** A new item of one kind, stamped with `at`. */
export function makeItem<K extends Kind>(
  kind: K,
  owner: ItemOwner,
  fields: Fields<K>,
  at: number,
): Extract<Item, { kind: K }> {
  const iso = new Date(at).toISOString();
  return {
    id: newId(at),
    botId: owner.botId,
    runId: owner.runId,
    sessionId: owner.sessionId,
    createdAt: iso,
    updatedAt: iso,
    fromHelper: owner.fromHelper ?? false,
    ...(owner.groupId ? { groupId: owner.groupId } : {}),
    kind,
    ...fields,
  } as Extract<Item, { kind: K }>;
}

export function makeNote(
  note: NoteKind,
  text: string,
  owner: ItemOwner,
  at: number,
  ref: string | null = null,
): Extract<Item, { kind: "note" }> {
  return makeItem("note", owner, { note, text, ref }, at);
}

/** The first non-empty line, cut to 140 characters, for the roster preview. */
export function previewOf(text: string): string {
  const line = text
    .split("\n")
    .map((l) => l.replace(/^#+\s*/, "").trim())
    .find((l) => l.length > 0);
  if (!line) return "";
  return line.length > 140 ? `${line.slice(0, 139)}…` : line;
}
