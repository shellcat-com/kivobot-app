// Where each app's logo comes from (UI round 1, T29). Four sources:
// - `glyph`: a brand glyph from the simple-icons package (CC0), by its slug.
// - `site`: the icon a web site publishes, fetched once by the daemon and cached.
// - `icon`: one icon file at a public HTTPS address, as the MCP registry lists it (M2, T45),
//   then the icon of `fallbackDomain`'s site when the file cannot be drawn.
// - `mac`: the icon of an app installed on this Mac, by the app's path.
// A custom connector uses the logo its registry entry names, else its server's site. This
// file is data only: the daemon draws and fetches the icons (apps/daemon/src/http/app-icons.ts).

export type AppLogo =
  | { kind: "glyph"; slug: string }
  /** `custom` marks a site the user added, which may be on a private network. */
  | { kind: "site"; domain: string; custom: boolean }
  /** Always under the public-only address rule. */
  | { kind: "icon"; url: string; fallbackDomain: string | null }
  | { kind: "mac"; path: string };

/** What a custom connector added from the MCP registry keeps about its logo (M2, T45). */
export interface LogoHint {
  iconUrl: string | null;
  /** The host of the server's website. */
  website: string | null;
}

const glyph = (slug: string): AppLogo => ({ kind: "glyph", slug });
const site = (domain: string): AppLogo => ({ kind: "site", domain, custom: false });
const mac = (name: string): AppLogo => ({ kind: "mac", path: `/System/Applications/${name}.app` });

/** One logo source for every app in the catalogue, by app id. */
export const APP_LOGOS: Readonly<Record<string, AppLogo>> = {
  // This Mac
  notes: mac("Notes"),
  reminders: mac("Reminders"),
  calendar: mac("Calendar"),
  contacts: mac("Contacts"),
  mail: mac("Mail"),
  messages: mac("Messages"),
  // Online, from simple-icons
  notion: glyph("notion"),
  linear: glyph("linear"),
  atlassian: glyph("atlassian"),
  trello: glyph("trello"),
  supabase: glyph("supabase"),
  cloudflare: glyph("cloudflare"),
  sentry: glyph("sentry"),
  stripe: glyph("stripe"),
  intercom: glyph("intercom"),
  zapier: glyph("zapier"),
  airtable: glyph("airtable"),
  clickup: glyph("clickup"),
  todoist: glyph("todoist"),
  github: glyph("github"),
  vercel: glyph("vercel"),
  pagerduty: glyph("pagerduty"),
  gmail: glyph("gmail"),
  "google-calendar": glyph("googlecalendar"),
  "google-drive": glyph("googledrive"),
  figma: glyph("figma"),
  asana: glyph("asana"),
  hubspot: glyph("hubspot"),
  dropbox: glyph("dropbox"),
  box: glyph("box"),
  x: glyph("x"),
  "whatsapp-business": glyph("whatsapp"),
  // Online, not in simple-icons: the site's own icon
  canva: site("www.canva.com"),
  monday: site("monday.com"),
  slack: site("slack.com"),
  "microsoft-365": site("www.microsoft365.com"),
};

/** A host name a site icon may be fetched from: letters, digits, dots, hyphens, and a port. */
const HOST = /^[a-z0-9]([a-z0-9-]*[a-z0-9])?(\.[a-z0-9]([a-z0-9-]*[a-z0-9])?)*(:\d{1,5})?$/;

/**
 * The logo source for an app: the catalogue's entry. For a custom connector: the icon its
 * registry entry names, then its website's icon, then its server's site. Null when there is
 * none, such as a connector started by a command.
 */
export function resolveLogo(
  app: { id: string; kind: "mac" | "online" | "custom"; host: string | null },
  logos: Readonly<Record<string, AppLogo>> = APP_LOGOS,
  hint: LogoHint | null = null,
): AppLogo | null {
  if (app.kind !== "custom") return Object.hasOwn(logos, app.id) ? (logos[app.id] ?? null) : null;
  const website = hint?.website?.toLowerCase() ?? "";
  const site = HOST.test(website) ? website : null;
  if (hint?.iconUrl && isPublicHttps(hint.iconUrl)) {
    return { kind: "icon", url: hint.iconUrl, fallbackDomain: site };
  }
  if (site) return { kind: "site", domain: site, custom: false };
  const host = app.host?.toLowerCase() ?? "";
  // A connector from the registry is held to the public-only rule, its logo too.
  return HOST.test(host) ? { kind: "site", domain: host, custom: hint === null } : null;
}

function isPublicHttps(value: string): boolean {
  try {
    const url = new URL(value);
    return url.protocol === "https:" && !url.username && !url.password;
  } catch {
    return false;
  }
}
