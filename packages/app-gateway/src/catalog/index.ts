import type { AppAvailability } from "@kivobot/contracts";

export { APP_LOGOS, type AppLogo, type LogoHint, resolveLogo } from "./logos";

// The app catalogue (master plan 4.17), as data. The source for every server address and
// sign-in method is research/apps-connectors.md, section 3. This file imports nothing that
// runs, so other parts of KivoBot can read it without the MCP client.

/** Category keys. The Apps screen turns each into a chip label. */
export const APP_CATEGORIES = [
  "notes",
  "tasks",
  "calendar",
  "people",
  "messages",
  "files",
  "developer",
  "design",
  "business",
  "automation",
] as const;
export type AppCategory = (typeof APP_CATEGORIES)[number];

/**
 * How an app connects.
 * - `mac`: KivoBot drives the Mac app. macOS asks the user once.
 * - `oauth`: the app's own sign-in page, with dynamic client registration.
 * - `client_file`: the app's own sign-in page, with KivoBot's public client file
 *   (`settings.oauthClientFileUrl`) or a client id the user registered and pasted (M2, T45).
 *   Until one of them is set, the app is not available.
 * - `token`: a token the user pastes.
 */
export type SignInMethod = "mac" | "oauth" | "client_file" | "token";

export interface CatalogApp {
  id: string;
  name: string;
  kind: "mac" | "online";
  category: AppCategory;
  /** One line on what a bot can do with the app. */
  summary: string;
  /** The app's official MCP server. Null for a This Mac app. */
  serverUrl: string | null;
  signIn: SignInMethod;
  /**
   * Null when the app can connect. Otherwise why not: the provider's approval, or the
   * client file (`needs_client_file` becomes `available` once the client file is set).
   */
  closed: { availability: Exclude<AppAvailability, "available">; reason: string } | null;
}

const PROVIDER_APPROVAL = "needs_provider_approval" as const;

export const CATALOG: readonly CatalogApp[] = [
  // ---- This Mac ----
  mac("notes", "Notes", "notes", "Search, read, and write notes."),
  mac("reminders", "Reminders", "tasks", "List, add, and complete reminders."),
  mac("calendar", "Calendar", "calendar", "Read events and add new ones."),
  mac("contacts", "Contacts", "people", "Look up a person's details."),
  mac("mail", "Mail", "messages", "Search and read mail, and prepare drafts."),
  mac("messages", "Messages", "messages", "Send a message to someone you name."),

  // ---- Online: the app's own sign-in page ----
  online(
    "notion",
    "Notion",
    "notes",
    "Search, read, and edit pages and databases.",
    "https://mcp.notion.com/mcp",
  ),
  online(
    "linear",
    "Linear",
    "tasks",
    "Find, create, and update issues and projects.",
    "https://mcp.linear.app/mcp",
  ),
  online(
    "atlassian",
    "Jira and Confluence",
    "tasks",
    "Work with Jira issues and Confluence pages.",
    "https://mcp.atlassian.com/v2/mcp",
  ),
  online(
    "trello",
    "Trello",
    "tasks",
    "Read and change boards, lists, and cards.",
    "https://mcp.trello.com/v1",
  ),
  online(
    "canva",
    "Canva",
    "design",
    "Search, create, and edit designs.",
    "https://mcp.canva.com/mcp",
  ),
  online(
    "supabase",
    "Supabase",
    "developer",
    "Manage projects, tables, and queries.",
    "https://mcp.supabase.com/mcp",
  ),
  online(
    "cloudflare",
    "Cloudflare",
    "developer",
    "Look up and manage Cloudflare resources.",
    "https://mcp.cloudflare.com/mcp",
  ),
  online(
    "sentry",
    "Sentry",
    "developer",
    "Look into errors, issues, and releases.",
    "https://mcp.sentry.dev/mcp",
  ),
  online(
    "stripe",
    "Stripe",
    "business",
    "Look up and manage payments, customers, and invoices.",
    "https://mcp.stripe.com",
  ),
  online(
    "intercom",
    "Intercom",
    "business",
    "Read and answer customer conversations.",
    "https://mcp.intercom.com/mcp",
  ),
  online(
    "zapier",
    "Zapier",
    "automation",
    "Run actions in other apps through Zapier.",
    "https://mcp.zapier.com/api/v1/connect",
  ),
  online(
    "airtable",
    "Airtable",
    "notes",
    "Read and change bases, tables, and records.",
    "https://mcp.airtable.com/mcp",
  ),
  online(
    "monday",
    "monday.com",
    "tasks",
    "Read and update boards and items.",
    "https://mcp.monday.com/mcp",
  ),
  online(
    "clickup",
    "ClickUp",
    "tasks",
    "Find, create, and update tasks.",
    "https://mcp.clickup.com/mcp",
  ),
  online(
    "todoist",
    "Todoist",
    "tasks",
    "List, add, and complete tasks.",
    "https://ai.todoist.net/mcp",
  ),

  // ---- Online: a token the user pastes ----
  {
    id: "github",
    name: "GitHub",
    kind: "online",
    category: "developer",
    summary: "Work with repositories, issues, and pull requests.",
    serverUrl: "https://api.githubcopilot.com/mcp/",
    signIn: "token",
    closed: null,
  },

  // ---- Online: needs KivoBot's public client file ----
  clientFile(
    "vercel",
    "Vercel",
    "developer",
    "Look up projects, deployments, and logs.",
    "https://mcp.vercel.com",
  ),
  clientFile(
    "pagerduty",
    "PagerDuty",
    "developer",
    "Look up and manage incidents and who is on call.",
    "https://mcp.pagerduty.com/mcp",
  ),

  // ---- Not available yet: the provider must approve each app ----
  closed(
    "slack",
    "Slack",
    "messages",
    "Read and send Slack messages.",
    "https://mcp.slack.com/mcp",
    "Slack lets only apps it has approved connect.",
  ),
  closed(
    "gmail",
    "Gmail",
    "messages",
    "Search, read, and send mail.",
    "https://gmailmcp.googleapis.com/mcp/v1",
    "Google must approve each app first.",
  ),
  closed(
    "google-calendar",
    "Google Calendar",
    "calendar",
    "Read and add calendar events.",
    "https://calendarmcp.googleapis.com/mcp/v1",
    "Google must approve each app first.",
  ),
  closed(
    "google-drive",
    "Google Drive",
    "files",
    "Find and read files, docs, and sheets.",
    "https://drivemcp.googleapis.com/mcp/v1",
    "Google must approve each app first.",
  ),
  closed(
    "microsoft-365",
    "Microsoft 365",
    "messages",
    "Work with Outlook, OneDrive, and Teams.",
    "https://workiq.svc.cloud.microsoft/mcp",
    "Your organisation must register each app with Microsoft first.",
  ),
  closed(
    "figma",
    "Figma",
    "design",
    "Read designs and their details.",
    "https://mcp.figma.com/mcp",
    "Figma lets only apps on its own list connect.",
  ),
  closed(
    "asana",
    "Asana",
    "tasks",
    "Find, create, and update tasks.",
    "https://mcp.asana.com/v2/mcp",
    "Asana needs a registered app with a secret key.",
  ),
  closed(
    "hubspot",
    "HubSpot",
    "business",
    "Look up and update contacts and deals.",
    "https://mcp.hubspot.com",
    "HubSpot needs a registered app with a secret key.",
  ),
  closed(
    "dropbox",
    "Dropbox",
    "files",
    "Find and read files.",
    "https://mcp.dropbox.com/mcp",
    "Dropbox lets only apps it trusts connect.",
  ),
  closed(
    "box",
    "Box",
    "files",
    "Find and read files.",
    "https://mcp.box.com",
    "A Box admin must issue a key for each app.",
  ),
  closed(
    "x",
    "X",
    "messages",
    "Read and write posts.",
    "https://api.x.com/mcp",
    "X needs each app to have its own developer account, billed per use.",
  ),
  closed(
    "whatsapp-business",
    "WhatsApp Business",
    "messages",
    "Send business messages.",
    "https://mcp.facebook.com/whatsapp_business_tools",
    "Meta lets only listed apps connect. It covers business messages, not personal chats.",
  ),
];

/** The ids of the This Mac apps. Their providers register with the gateway. */
export const MAC_APP_IDS = CATALOG.filter((a) => a.kind === "mac").map((a) => a.id);

/** The catalogue entry for an app, or null. */
export function catalogApp(
  id: string,
  catalog: readonly CatalogApp[] = CATALOG,
): CatalogApp | null {
  return catalog.find((a) => a.id === id) ?? null;
}

/**
 * Whether an app can connect now. An app that needs the client file becomes available once
 * `settings.oauthClientFileUrl` is set, or once the user pastes a client id for it.
 */
export function availabilityOf(
  app: CatalogApp,
  settings: { oauthClientFileUrl: string | null },
  clientId: string | null = null,
): AppAvailability {
  if (!app.closed) return "available";
  if (
    app.closed.availability === "needs_client_file" &&
    (settings.oauthClientFileUrl || clientId)
  ) {
    return "available";
  }
  return app.closed.availability;
}

/** The host part of an app's server address, which the Connect step shows (master plan 7.7). */
export function hostOf(url: string | null): string | null {
  if (!url) return null;
  try {
    return new URL(url).host;
  } catch {
    return null;
  }
}

function mac(id: string, name: string, category: AppCategory, summary: string): CatalogApp {
  return { id, name, kind: "mac", category, summary, serverUrl: null, signIn: "mac", closed: null };
}

function online(
  id: string,
  name: string,
  category: AppCategory,
  summary: string,
  serverUrl: string,
): CatalogApp {
  return { id, name, kind: "online", category, summary, serverUrl, signIn: "oauth", closed: null };
}

function clientFile(
  id: string,
  name: string,
  category: AppCategory,
  summary: string,
  serverUrl: string,
): CatalogApp {
  return {
    id,
    name,
    kind: "online",
    category,
    summary,
    serverUrl,
    signIn: "client_file",
    closed: {
      availability: "needs_client_file",
      reason: `${name} accepts only apps it knows. Open it to paste a client id or set up KivoBot's client file.`,
    },
  };
}

function closed(
  id: string,
  name: string,
  category: AppCategory,
  summary: string,
  serverUrl: string,
  reason: string,
): CatalogApp {
  return {
    id,
    name,
    kind: "online",
    category,
    summary,
    serverUrl,
    signIn: "oauth",
    closed: { availability: PROVIDER_APPROVAL, reason },
  };
}
