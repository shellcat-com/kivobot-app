// Fixtures for the chat's component tests. Built on the contract examples.

import type { Approval, Bot, Connection, Item, NoteKind, Question, Run } from "@kivobot/contracts";
import { examples } from "@kivobot/contracts/examples";
import { useAppStore } from "../../../hooks";
import type { AppState } from "../../../state/types";

export const bot: Bot = { ...examples.bot, avatar: { shape: "fox", color: "teal" } };
export const connection: Connection = {
  ...examples.connection,
  id: bot.connectionId,
  label: "Claude Code",
};

export function approval(patch: Partial<Approval> = {}): Approval {
  return { ...examples.approval, ...patch };
}

export function question(patch: Partial<Question> = {}): Question {
  return { ...examples.question, ...patch };
}

export function run(patch: Partial<Run> = {}): Run {
  return { ...examples.run, ...patch };
}

export function note(kind: NoteKind, patch: Partial<Extract<Item, { kind: "note" }>> = {}) {
  return {
    ...examples.items.note,
    id: `${examples.ids.item}N${kind}`,
    runId: examples.ids.run,
    note: kind,
    text: `Note ${kind}`,
    ...patch,
  } satisfies Extract<Item, { kind: "note" }>;
}

/**
 * Puts state in the store for a static render. Zustand reads its initial state on the server
 * render path, so the fixture goes there as well as into the live state.
 */
export function seed(patch: Partial<AppState>): void {
  const base: Partial<AppState> = {
    connection: "open",
    ready: true,
    bots: { [bot.id]: bot },
    connections: { [connection.id]: connection },
  };
  const next = { ...base, ...patch };
  useAppStore.setState(next);
  Object.assign(useAppStore.getInitialState(), next);
}

export const context = { botId: bot.id, bot };
