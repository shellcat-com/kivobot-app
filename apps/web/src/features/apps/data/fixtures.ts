import type {
  AppInfo,
  AppToolInfo,
  AppToolLevel,
  NoteItem,
  RegistryServer,
  RpcMethod,
  RpcParams,
  RpcResult,
} from "@kivobot/contracts";
import { RequestError } from "../../../client/socket";
import { useAppStore } from "../../../state/store";

// Fixture answers for `apps.*` while the apps gateway (T19) is not merged. Dev only: they are
// used only behind the fixture flag, and only after the daemon answers `not_implemented`.
// A change sets the app in the page's store, the way an `app.updated` event would.

const METHODS = [
  "apps.list",
  "apps.connect",
  "apps.disconnect",
  "apps.addCustom",
  "apps.removeCustom",
  "apps.tools",
  "apps.setToolLevel",
  "apps.registrySearch",
  "apps.setClientId",
  "apps.clientFile",
] as const;
export type AppsFixtureMethod = (typeof METHODS)[number];

export function isAppsFixtureMethod(method: RpcMethod): method is AppsFixtureMethod {
  return (METHODS as readonly string[]).includes(method);
}

/** How long a fixture sign-in takes before it finishes by itself. */
export const FIXTURE_SIGN_IN_MS = 2500;

type Seed = [id: string, name: string, category: string, summary: string, host: string | null];

const MAC: Seed[] = [
  ["notes", "Notes", "notes", "Search, read, and add to your notes.", null],
  ["reminders", "Reminders", "tasks", "List, add, and complete reminders.", null],
  ["calendar", "Calendar", "calendar", "See your day and add events.", null],
  ["contacts", "Contacts", "people", "Look up the people you ask about.", null],
  ["mail", "Mail", "messages", "Search mail and draft replies.", null],
  ["messages", "Messages", "messages", "Send a message to a person you name.", null],
];

const ONLINE: Seed[] = [
  ["notion", "Notion", "notes", "Search, read, and create pages.", "mcp.notion.com"],
  ["linear", "Linear", "tasks", "Find, file, and update issues.", "mcp.linear.app"],
  ["atlassian", "Jira and Confluence", "tasks", "Work with issues and pages.", "mcp.atlassian.com"],
  ["trello", "Trello", "tasks", "Read boards and move cards.", "mcp.trello.com"],
  ["canva", "Canva", "design", "Find designs and start new ones.", "mcp.canva.com"],
  ["supabase", "Supabase", "developer", "Look at tables, logs, and projects.", "mcp.supabase.com"],
  ["cloudflare", "Cloudflare", "developer", "Check Workers, DNS, and logs.", "mcp.cloudflare.com"],
  ["sentry", "Sentry", "developer", "Read errors and update issues.", "mcp.sentry.dev"],
  ["stripe", "Stripe", "business", "Look up payments and customers.", "mcp.stripe.com"],
  ["intercom", "Intercom", "business", "Search and answer conversations.", "mcp.intercom.com"],
  ["zapier", "Zapier", "automation", "Run actions in thousands of apps.", "mcp.zapier.com"],
  ["airtable", "Airtable", "business", "Read and change records.", "mcp.airtable.com"],
  ["monday", "monday.com", "tasks", "Read boards and update items.", "mcp.monday.com"],
  ["clickup", "ClickUp", "tasks", "Find and update tasks.", "mcp.clickup.com"],
  ["todoist", "Todoist", "tasks", "Add and complete tasks.", "ai.todoist.net"],
  [
    "github",
    "GitHub",
    "developer",
    "Read repos, issues, and pull requests.",
    "api.githubcopilot.com",
  ],
];

const CLIENT_FILE: Seed[] = [
  ["vercel", "Vercel", "developer", "Check deployments and logs.", "mcp.vercel.com"],
  ["pagerduty", "PagerDuty", "developer", "See and answer incidents.", "mcp.pagerduty.com"],
];

const CLOSED: Seed[] = [
  ["slack", "Slack", "messages", "Read and send messages.", "mcp.slack.com"],
  ["gmail", "Gmail", "messages", "Search and draft mail.", null],
  ["google-calendar", "Google Calendar", "calendar", "See and add events.", null],
  ["google-drive", "Google Drive", "files", "Find and read files.", null],
  ["microsoft-365", "Microsoft 365", "files", "Outlook, OneDrive, and Teams.", null],
  ["figma", "Figma", "design", "Read design files.", "mcp.figma.com"],
  ["asana", "Asana", "tasks", "Find and update tasks.", "mcp.asana.com"],
  ["hubspot", "HubSpot", "business", "Look up contacts and deals.", "mcp.hubspot.com"],
  ["dropbox", "Dropbox", "files", "Find and read files.", "mcp.dropbox.com"],
  ["box", "Box", "files", "Find and read files.", "mcp.box.com"],
  ["x", "X", "messages", "Read and post.", "api.x.com"],
  ["whatsapp", "WhatsApp Business", "messages", "Business messages.", null],
];

const T0 = "2026-11-20T09:00:00.000Z";

function seed(
  [id, name, category, summary, host]: Seed,
  kind: AppInfo["kind"],
  availability: AppInfo["availability"],
): AppInfo {
  return {
    id,
    name,
    kind,
    category,
    summary,
    availability,
    reason:
      availability === "needs_provider_approval"
        ? `${name} lets only apps it has approved connect, and KivoBot is not approved yet.`
        : availability === "needs_client_file"
          ? `${name} needs a client file at a web address that KivoBot does not have yet.`
          : null,
    state: "not_connected",
    host,
    error: null,
    connectedAt: null,
    clientId: null,
    needsClient: availability === "needs_client_file",
  };
}

/** The fixture catalogue. Linear and Notes are connected, Stripe needs a new sign-in. */
export function fixtureApps(): AppInfo[] {
  const list = [
    ...MAC.map((s) => seed(s, "mac", "available")),
    ...ONLINE.map((s) => seed(s, "online", "available")),
    ...CLIENT_FILE.map((s) => seed(s, "online", "needs_client_file")),
    ...CLOSED.map((s) => seed(s, "online", "needs_provider_approval")),
  ];
  return list.map((app) => {
    if (app.id === "linear" || app.id === "notes") {
      return { ...app, state: "connected", connectedAt: T0 };
    }
    // Calendar and Reminders go through KivoBot Calendar helper (T44).
    if (app.id === "calendar" || app.id === "reminders") {
      return { ...app, access: { path: "eventkit", fallback: null, denied: false } };
    }
    if (app.id === "stripe") {
      return {
        ...app,
        state: "needs_reconnect",
        connectedAt: T0,
        error: "Stripe ends a sign-in after 14 days.",
      };
    }
    return app;
  });
}

type ToolSeed = [name: string, title: string, description: string, effect: AppToolInfo["effect"]];

const TOOLS: Record<string, ToolSeed[]> = {
  notion: [
    ["search", "Search pages", "Find pages by words in the title or the text.", "read"],
    ["fetch", "Read a page", "Read one page and its blocks.", "read"],
    ["create_page", "Create a page", "Make a new page under a parent page.", "change"],
    ["update_page", "Update a page", "Change a page's title, properties, or text.", "change"],
    ["add_comment", "Add a comment", "Comment on a page.", "change"],
  ],
  linear: [
    ["list_issues", "List issues", "List issues by team, state, or person.", "read"],
    ["get_issue", "Read an issue", "Read one issue with its comments.", "read"],
    ["create_issue", "Create an issue", "File a new issue in a team.", "change"],
    ["update_issue", "Update an issue", "Change an issue's state, owner, or text.", "change"],
  ],
  notes: [
    ["search_notes", "Search notes", "Find notes by words in the title or the text.", "read"],
    ["read_note", "Read a note", "Read one note as plain text.", "read"],
    ["create_note", "Create a note", "Make a new note.", "change"],
    ["append_note", "Add to a note", "Add text to the end of a note.", "change"],
    ["delete_note", "Delete a note", "Move a note to Recently Deleted.", "change"],
  ],
  reminders: [
    ["list_reminders", "List reminders", "List reminders in a list or due in a range.", "read"],
    ["add_reminder", "Add a reminder", "Add a reminder with an optional due time.", "change"],
    ["complete_reminder", "Complete a reminder", "Mark a reminder as done.", "change"],
    ["delete_reminder", "Delete a reminder", "Remove a reminder.", "change"],
  ],
  calendar: [
    ["list_events", "List events", "List events in a date range.", "read"],
    ["add_event", "Add an event", "Add an event to a calendar.", "change"],
    ["change_event", "Change an event", "Move or rename an event.", "change"],
    ["delete_event", "Delete an event", "Remove an event.", "change"],
  ],
  contacts: [
    ["find_person", "Look up a person", "Find a contact by name, email, or phone.", "read"],
  ],
  mail: [
    ["search_mail", "Search mail", "Find messages by sender, subject, or words.", "read"],
    ["read_message", "Read a message", "Read one message.", "read"],
    ["draft_message", "Prepare a draft", "Save a draft in Mail without sending it.", "change"],
    ["send_mail", "Send mail", "Send a message from Mail.", "change"],
  ],
  messages: [["send_message", "Send a message", "Send a message to a person you name.", "change"]],
};

function generic(app: AppInfo): ToolSeed[] {
  return [
    ["search", "Search", `Search ${app.name}.`, "read"],
    ["get", "Read an item", `Read one item from ${app.name}.`, "read"],
    ["create", "Create an item", `Create an item in ${app.name}.`, "change"],
    ["call", "Run an action", "The server does not say whether this changes anything.", "unknown"],
  ];
}

function toolsFor(app: AppInfo): AppToolInfo[] {
  return (TOOLS[app.id] ?? generic(app)).map(([name, title, description, effect]) => ({
    appId: app.id,
    name,
    title,
    description,
    effect,
    level: effect === "read" ? "always_allow" : "ask_first",
    alwaysAsk: /^send/.test(name),
  }));
}

interface FixtureState {
  apps: Map<string, AppInfo>;
  levels: Map<string, AppToolLevel>;
  timers: Map<string, ReturnType<typeof setTimeout>>;
}

let state: FixtureState | null = null;

function fixtureState(): FixtureState {
  state ??= {
    apps: new Map(fixtureApps().map((a) => [a.id, a])),
    levels: new Map(),
    timers: new Map(),
  };
  return state;
}

/** For tests: start over. */
export function resetAppsFixtures(): void {
  if (state) for (const timer of state.timers.values()) clearTimeout(timer);
  state = null;
}

function fail(code: "not_found" | "invalid", message: string): never {
  throw new RequestError({ code, message });
}

function appOrFail(id: string): AppInfo {
  const app = fixtureState().apps.get(id);
  if (!app) fail("not_found", "That app is not in the list.");
  return app;
}

/** Saves the app and puts it in the page's store, as `app.updated` would. */
function put(app: AppInfo): AppInfo {
  fixtureState().apps.set(app.id, app);
  useAppStore.setState((s) => ({ apps: { ...s.apps, [app.id]: app } }));
  return app;
}

function stopTimer(id: string): void {
  const s = fixtureState();
  const timer = s.timers.get(id);
  if (timer) clearTimeout(timer);
  s.timers.delete(id);
}

function connect(p: RpcParams<"apps.connect">): RpcResult<"apps.connect"> {
  const app = appOrFail(p.appId);
  if (app.availability !== "available") fail("invalid", app.reason ?? "Not available yet.");
  const now = new Date().toISOString();
  if (app.id === "reminders") {
    // macOS refuses the helper, so the details show the way to System Settings (T44).
    return {
      app: put({
        ...app,
        state: "error",
        error: "macOS has not let KivoBot's Calendar helper use your reminders.",
        access: { path: "eventkit", fallback: null, denied: true },
      }),
      signInUrl: null,
    };
  }
  if (app.kind === "mac" || app.kind === "custom") {
    return {
      app: put({ ...app, state: "connected", error: null, connectedAt: now }),
      signInUrl: null,
    };
  }
  if (app.id === "github") {
    if (!p.token) fail("invalid", "GitHub needs a personal access token.");
    return {
      app: put({ ...app, state: "connected", error: null, connectedAt: now }),
      signInUrl: null,
    };
  }
  stopTimer(app.id);
  const connecting = put({ ...app, state: "connecting", error: null });
  fixtureState().timers.set(
    app.id,
    setTimeout(() => {
      fixtureState().timers.delete(app.id);
      const current = fixtureState().apps.get(app.id);
      if (current?.state !== "connecting") return;
      put(
        app.id === "sentry"
          ? { ...current, state: "error", error: "Sentry's sign-in page did not answer." }
          : { ...current, state: "connected", error: null, connectedAt: new Date().toISOString() },
      );
    }, FIXTURE_SIGN_IN_MS),
  );
  // A name that never resolves, so a fixture sign-in never reaches a real service.
  return { app: connecting, signInUrl: "https://sign-in.invalid/" };
}

function slug(name: string): string {
  return (
    name
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, "-")
      .replace(/^-|-$/g, "") || "connector"
  );
}

function addCustom(p: RpcParams<"apps.addCustom">): RpcResult<"apps.addCustom"> {
  let id = `custom-${slug(p.name)}`;
  for (let n = 2; fixtureState().apps.has(id); n++) id = `custom-${slug(p.name)}-${n}`;
  return put({
    id,
    name: p.name.trim(),
    kind: "custom",
    category: "custom",
    summary: p.url ? `A server at ${new URL(p.url).host}.` : "A server started by a command.",
    availability: "available",
    reason: null,
    state: "connected",
    host: p.url ? new URL(p.url).host : null,
    error: null,
    connectedAt: new Date().toISOString(),
    clientId: null,
    needsClient: false,
  });
}

/** Two registry servers for fixture mode (T45): one that connects, one to install. */
const FIXTURE_REGISTRY: RegistryServer[] = [
  {
    name: "com.example/wiki",
    title: "Team Wiki",
    publisher: "example.com",
    description: "Search and edit the team wiki.",
    version: "1.0.0",
    websiteUrl: null,
    logoId: null,
    remote: {
      url: "https://wiki.example.com/mcp",
      transport: "streamable-http",
      needsToken: false,
      problem: null,
    },
    packages: [],
    addedAppId: null,
  },
  {
    name: "io.github.someone/files",
    title: "Files",
    publisher: "github.com/someone",
    description: "Read files in one folder.",
    version: "0.2.0",
    websiteUrl: null,
    logoId: null,
    remote: null,
    packages: [
      {
        registryType: "npm",
        identifier: "@someone/files",
        version: "0.2.0",
        command: "npx -y @someone/files@0.2.0",
        envNames: [],
      },
    ],
    addedAppId: null,
  },
];

const handlers: { [M in AppsFixtureMethod]: (p: RpcParams<M>) => RpcResult<M> } = {
  "apps.list": () => {
    const apps = [...fixtureState().apps.values()];
    useAppStore.setState((s) => ({
      apps: { ...s.apps, ...Object.fromEntries(apps.map((a) => [a.id, a])) },
    }));
    return { apps };
  },
  "apps.connect": connect,
  "apps.disconnect": (p) => {
    const app = appOrFail(p.appId);
    stopTimer(app.id);
    put({ ...app, state: "not_connected", error: null, connectedAt: null });
    return { ok: true };
  },
  "apps.addCustom": addCustom,
  "apps.removeCustom": (p) => {
    const app = appOrFail(p.appId);
    if (app.kind !== "custom") fail("invalid", "Only a custom connector can be removed.");
    fixtureState().apps.delete(app.id);
    return { ok: true };
  },
  "apps.tools": (p) => {
    const app = appOrFail(p.appId);
    const levels = fixtureState().levels;
    return {
      tools: toolsFor(app).map((tool) => ({
        ...tool,
        level: levels.get(`${app.id}/${tool.name}`) ?? tool.level,
      })),
    };
  },
  // T45: the registry and client registration, offline, so fixture mode never reaches out.
  "apps.registrySearch": (p) => ({
    servers: FIXTURE_REGISTRY.filter((s) =>
      `${s.name} ${s.title}`.toLowerCase().includes(p.query.toLowerCase()),
    ),
    nextCursor: null,
  }),
  "apps.setClientId": (p) => {
    const app = appOrFail(p.appId);
    const clientId = p.clientId?.trim() || null;
    // A fixture app that needs a client file opens with a client id, as the gateway's do.
    if (!(app.kind === "online" && app.needsClient)) return put({ ...app, clientId });
    return put({
      ...app,
      clientId,
      availability: clientId ? "available" : "needs_client_file",
      reason: clientId
        ? null
        : `${app.name} needs a client file at a web address that KivoBot does not have yet.`,
    });
  },
  "apps.clientFile": () => ({
    url: null,
    status: "not_set",
    message: "No client file address is set.",
    document: null,
  }),
  "apps.setToolLevel": (p) => {
    const app = appOrFail(p.appId);
    const tool = toolsFor(app).find((x) => x.name === p.tool);
    if (!tool) fail("not_found", "That tool is not in the list.");
    if (tool.alwaysAsk && p.level === "always_allow") {
      fail("invalid", "Sending always asks first.");
    }
    fixtureState().levels.set(`${app.id}/${tool.name}`, p.level);
    return { ...tool, level: p.level };
  },
};

export async function fixtureAppsCall<M extends AppsFixtureMethod>(
  method: M,
  params: RpcParams<M>,
): Promise<RpcResult<M>> {
  // A short wait, so loading states show as they would against the daemon.
  await new Promise((resolve) => setTimeout(resolve, 120));
  return (handlers[method] as (p: RpcParams<M>) => RpcResult<M>)(params);
}

/**
 * Dev only: adds an `app_connect` note to the open chat of the bot with this name, as
 * `apps_request_connect` (T20) will. It lives in the page only and is gone after a reload.
 */
export function addFixtureConnectNote(botName: string, appId: string, text = ""): string {
  const bot = Object.values(useAppStore.getState().bots).find((b) => b.name === botName);
  if (!bot) throw new Error(`No bot named ${botName}.`);
  const botId = bot.id;
  const now = new Date().toISOString();
  const item: NoteItem = {
    id: `fixture-note-${appId}-${Date.now().toString(36)}`,
    botId,
    runId: null,
    sessionId: null,
    createdAt: now,
    updatedAt: now,
    fromHelper: false,
    kind: "note",
    note: "app_connect",
    text,
    ref: appId,
  };
  useAppStore.setState((s) => {
    const chat = s.chats[botId];
    return {
      items: { ...s.items, [item.id]: item },
      chats: chat ? { ...s.chats, [botId]: { ...chat, ids: [...chat.ids, item.id] } } : s.chats,
    };
  });
  return item.id;
}
