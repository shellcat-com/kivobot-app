import { type Connection, LIMITS } from "@kivobot/contracts";
import { t } from "../../copy/en";
import { isReady } from "../../hooks";

export interface NewBotCheck {
  /** Create can be pressed. */
  ok: boolean;
  /** Shown under the name field. Only for a name the user has typed. */
  nameError: string | null;
  /** Why Create is disabled, for its tooltip. */
  blocked: string | null;
}

/** The create-bot rules (master plan 5.2): a name, a ready provider, and the daemon. */
export function checkNewBot(input: {
  name: string;
  connectionId: string | null;
  connections: Connection[];
  online: boolean;
}): NewBotCheck {
  const name = input.name.trim();
  let nameError: string | null = null;
  if (name.length > LIMITS.botName) nameError = t("bots.create.nameTooLong", { n: LIMITS.botName });
  const connection = input.connections.find((c) => c.id === input.connectionId) ?? null;
  let blocked: string | null = null;
  if (!input.online) blocked = t("bots.create.offline");
  else if (!name) blocked = t("bots.create.needsName");
  else if (nameError) blocked = nameError;
  else if (!connection || !isReady(connection)) blocked = t("bots.create.needsProvider");
  return { ok: blocked === null, nameError, blocked };
}
