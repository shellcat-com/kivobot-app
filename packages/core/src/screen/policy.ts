// The rules of a bot's browser (M2, T42): which addresses it may open, which need the user's
// card first, and what those cards say. The daemon's screen manager (packages/screen) applies
// them to every request the browser makes, and to every connection its proxy makes.

/** How an address resolves: on the internet, on the local network, on this Mac, or never allowed. */
export type AddressKind = "public" | "private" | "loopback" | "forbidden";

/** A site as the cards and the allowed list name it. */
export type Site = string;

/**
 * A site the user allowed, and whether they allowed it as a local address. A site allowed
 * while it was public is asked about again, with the local warning, if it later resolves to
 * the local network or this Mac.
 */
export interface ApprovedSite {
  site: Site;
  local: boolean;
}

/** Local network or this Mac. */
export function isLocal(address: AddressKind): boolean {
  return address === "private" || address === "loopback";
}

/**
 * A host as sites name it: lower case without a leading "www.". An IPv6 address is written
 * in its short form inside brackets, so "[::1]", "::1", and "0:0:0:0:0:0:0:1" are one host.
 */
export function hostKey(host: string): string {
  const bare = host.replace(/^\[|\]$/g, "").toLowerCase();
  if (bare.includes(":")) {
    try {
      return new URL(`http://[${bare}]/`).hostname;
    } catch {
      return `[${bare}]`;
    }
  }
  return bare.replace(/^www\./, "");
}

/**
 * The site an address belongs to: its host (see `hostKey`), plus the port when it is not the
 * scheme's own. A subdomain is a site of its own.
 */
export function siteOf(url: URL): Site {
  const host = hostKey(url.hostname);
  return url.port ? `${host}:${url.port}` : host;
}

/**
 * The sites a connection to this host and port may belong to. The proxy does not know the
 * scheme, so port 80 or 443 also matches the site without a port.
 */
export function sitesForConnection(host: string, port: number): Site[] {
  const key = hostKey(host);
  return port === 80 || port === 443 ? [`${key}:${port}`, key] : [`${key}:${port}`];
}

/** Whether a site is allowed for an address of this kind. */
export function approves(
  allowed: readonly ApprovedSite[],
  sites: Site | readonly Site[],
  address: AddressKind,
): boolean {
  const wanted = typeof sites === "string" ? [sites] : sites;
  if (address === "forbidden") return false;
  return allowed.some((a) => wanted.includes(a.site) && (a.local || !isLocal(address)));
}

export type VisitDecision =
  | { kind: "allow"; site: Site }
  /** Ask the user with a card. `local`: the address is on the local network or this Mac. */
  | { kind: "ask"; site: Site; local: boolean }
  | { kind: "refuse"; reason: string };

/** The address checks that need no network: scheme and credentials. null when it may go on. */
export function shapeRefusal(url: URL): string | null {
  if (url.protocol !== "http:" && url.protocol !== "https:") {
    return "Only web addresses that start with https:// or http:// can be opened.";
  }
  if (url.username || url.password) {
    return "Leave the user name and password out of the address.";
  }
  return null;
}

/**
 * Whether the bot may go to this page. A site it has not used before needs the user's card.
 * A local address needs it too, with a warning, unless the site was allowed as local. A host
 * that cannot be resolved (`address` null), and link-local, metadata, and broadcast addresses
 * are refused.
 */
export function decideVisit(
  url: URL,
  address: AddressKind | null,
  allowed: readonly ApprovedSite[],
): VisitDecision {
  const shape = shapeRefusal(url);
  if (shape) return { kind: "refuse", reason: shape };
  if (address === null) return { kind: "refuse", reason: `${url.hostname} cannot be found.` };
  if (address === "forbidden") {
    return {
      kind: "refuse",
      reason: `${url.hostname} is a link-local, metadata, or broadcast address. KivoBot never opens those.`,
    };
  }
  const site = siteOf(url);
  if (approves(allowed, site, address)) return { kind: "allow", site };
  return { kind: "ask", site, local: isLocal(address) };
}

/**
 * Whether one request of a page may go out: the page itself and what it loads. A page may
 * load from any public address. A local address must be a site allowed as local, for the bot
 * and the user alike, so a page cannot reach the router or a server on this Mac by itself.
 * A top-level navigation to a public site needs the site allowed while the bot drives; the
 * user may go anywhere public. A host that cannot be resolved is refused.
 */
export function requestAllowed(input: {
  url: URL;
  address: AddressKind | null;
  allowed: readonly ApprovedSite[];
  /** A navigation of the top page, not a picture or a script. */
  navigation: boolean;
  byUser: boolean;
}): boolean {
  const { url, address } = input;
  if (url.protocol !== "http:" && url.protocol !== "https:") return true;
  if (address === null || address === "forbidden") return false;
  const known = approves(input.allowed, siteOf(url), address);
  if (isLocal(address)) return known;
  if (!input.navigation || input.byUser) return true;
  return known;
}

/** What an approval card shows. */
export interface ScreenCard {
  title: string;
  detail: string;
  warning: string | null;
}

const DETAIL_MAX = 500;

function clip(text: string): string {
  return text.length > DETAIL_MAX ? `${text.slice(0, DETAIL_MAX - 1)}…` : text;
}

/** The card for a site the bot has not used before, or a known site that is now local. */
export function siteCard(url: URL, site: Site, local: boolean): ScreenCard {
  return {
    title: `Allow ${site} for this bot`,
    detail: clip(url.href),
    warning: local
      ? "This address is on your local network or on this Mac. Allow it only if this bot may reach what runs there."
      : null,
  };
}

/**
 * The card for typing into a password field, or a field that was one. The text and the key
 * are never shown: `what` is a count, such as "7 characters" or "1 key press".
 */
export function passwordCard(site: Site, field: string, what: string): ScreenCard {
  const label = field.trim() ? `"${clip(field.trim()).slice(0, 80)}"` : "a password field";
  return {
    title: `Type into a password field on ${site}`,
    detail: `${what} into ${label}`,
    warning: "Allow this only if you gave this bot the password for this site.",
  };
}

/** "1 character", "7 characters". */
export function characters(n: number): string {
  return `${n} ${n === 1 ? "character" : "characters"}`;
}

/**
 * Keys a bot may press in a password field, or one that was, without a card. They move or
 * delete; they add no text. Any other key or combination asks.
 */
export const PASSWORD_SAFE_KEYS: readonly string[] = [
  "Tab",
  "Enter",
  "Escape",
  "ArrowUp",
  "ArrowDown",
  "ArrowLeft",
  "ArrowRight",
  "Backspace",
];
