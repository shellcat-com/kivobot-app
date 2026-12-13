// A link to one bot (Copy, then "Link to this bot"): this page's address with `#bot=<id>`.
// Opening it shows that bot. Pasting it into a message box makes the same chip as an @
// mention (master plan 4.18).

const PATTERN = /\b(https?:\/\/[^\s#]+)#bot=([A-Za-z0-9._:-]+)/g;

/** The two names of this computer. KivoBot answers on both, so a link may carry either. */
const LOCAL_HOSTS = new Set(["localhost", "127.0.0.1"]);

function pageOrigin(): string {
  return globalThis.location?.origin ?? "";
}

export function botLink(botId: string, origin = pageOrigin()): string {
  return `${origin}/#bot=${botId}`;
}

/** The bot id in a `#bot=<id>` hash, or null. */
export function botIdFromHash(hash: string): string | null {
  const match = /^#bot=([A-Za-z0-9._:-]+)$/.exec(hash);
  return match?.[1] ?? null;
}

/**
 * True when `address` is on the same site as `origin`. `localhost` and `127.0.0.1` with the
 * same scheme and port are the same site.
 */
export function sameSite(address: string, origin: string): boolean {
  let a: URL;
  let b: URL;
  try {
    a = new URL(address);
    b = new URL(origin);
  } catch {
    return false;
  }
  if (a.origin === b.origin) return true;
  return (
    a.protocol === b.protocol &&
    a.port === b.port &&
    LOCAL_HOSTS.has(a.hostname) &&
    LOCAL_HOSTS.has(b.hostname)
  );
}

/**
 * Splits pasted text into its bot links and the rest. Only links to this page (`origin`) and
 * to bots in `known` count: an address from somewhere else stays as text. `text` is what
 * remains with those links taken out and spaces tidied.
 */
export function takeBotLinks(
  pasted: string,
  known: (id: string) => boolean,
  origin = pageOrigin(),
): { ids: string[]; text: string } {
  const ids: string[] = [];
  const text = pasted.replace(PATTERN, (whole, address: string, id: string) => {
    if (!sameSite(address, origin) || !known(id)) return whole;
    if (!ids.includes(id)) ids.push(id);
    return "";
  });
  return { ids, text: ids.length === 0 ? pasted : text.replace(/[ \t]{2,}/g, " ").trim() };
}
