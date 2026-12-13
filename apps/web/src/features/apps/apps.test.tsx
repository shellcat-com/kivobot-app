import { afterEach, beforeEach, describe, expect, test } from "bun:test";
import type { AppInfo, AppToolInfo, Bot, NoteItem } from "@kivobot/contracts";
import { examples } from "@kivobot/contracts/examples";
import { renderToStaticMarkup } from "react-dom/server";
import { RequestError } from "../../client/socket";
import { useAppStore } from "../../hooks";
import { emptyState } from "../../state/types";
import { clearDetailsSlots } from "../panels/store";
import { AppDetail } from "./AppDetail";
import { AppRow } from "./AppRow";
import { AppsButton } from "./AppsButton";
import { AppList } from "./AppsDialog";
import { AppTile, logoIsInset, logoUrl } from "./AppTile";
import { BotAppsList } from "./BotAppsList";
import { ClientSetup, validFileUrl } from "./ClientSetup";
import { ConnectCard } from "./ConnectCard";
import { CustomConnectorForm } from "./CustomConnectorForm";
import {
  ALL,
  alwaysAsks,
  appText,
  buttonState,
  categories,
  categoryLabel,
  customUrlProblem,
  filterApps,
  groupApps,
  groupOf,
  isLinked,
  levelAllowed,
  linkedIds,
  nameList,
  nextAllowed,
  safeSignInUrl,
  splitTools,
  unavailableReason,
  validCustomUrl,
} from "./catalog";
import { FIXTURE_SIGN_IN_MS, fixtureApps, resetAppsFixtures } from "./data/fixtures";
import { appsCall, forcedFixtures, resetAppsSource, setAppsFixtureMode } from "./data/source";
import { RegistryView } from "./RegistryView";
import { ToolLevelList } from "./ToolLevelList";
import { resetAppsUi, useAppsUi } from "./ui";
import { type AppsState, connectApp, openSignIn, resetAppsLoad } from "./useApps";

const html = (node: React.ReactNode) => renderToStaticMarkup(node);
const noop = () => {};

function app(over: Partial<AppInfo> & Pick<AppInfo, "id" | "name">): AppInfo {
  return {
    kind: "online",
    category: "Productivity",
    summary: `Use ${over.name}.`,
    availability: "available",
    reason: null,
    state: "not_connected",
    host: `mcp.${over.id}.com`,
    error: null,
    connectedAt: null,
    clientId: null,
    needsClient: false,
    ...over,
  };
}

const T0 = "2026-11-20T09:00:00.000Z";
const notion = app({ id: "notion", name: "Notion", summary: "Search, read, and create pages." });
const linear = app({
  id: "linear",
  name: "Linear",
  category: "Projects",
  state: "connected",
  connectedAt: T0,
});
const notes = app({ id: "notes", name: "Notes", kind: "mac" });
const stripe = app({
  id: "stripe",
  name: "Stripe",
  category: "Business",
  state: "needs_reconnect",
  connectedAt: T0,
  error: "Stripe ends a sign-in after 14 days.",
});
const slack = app({
  id: "slack",
  name: "Slack",
  availability: "needs_provider_approval",
  reason: "Slack lets only approved apps connect.",
});
const ALL_APPS = [notion, linear, notes, stripe, slack];

function tool(over: Partial<AppToolInfo> & Pick<AppToolInfo, "name">): AppToolInfo {
  return {
    appId: "mail",
    title: over.name,
    description: "",
    effect: "change",
    level: "ask_first",
    alwaysAsk: false,
    ...over,
  };
}

const bot = (over: Partial<Bot> & Pick<Bot, "id" | "name">): Bot => ({ ...examples.bot, ...over });

function ready(apps: AppInfo[] = ALL_APPS): AppsState {
  return { apps, status: "ready", error: null, retry: noop };
}

// A static render reads a store's initial state, so tests set both (as panels.test does).
const appInitial = { ...useAppStore.getInitialState() };
const uiInitial = { ...useAppsUi.getInitialState() };

function setApp(patch: Partial<ReturnType<typeof useAppStore.getState>>): void {
  useAppStore.setState(patch);
  Object.assign(useAppStore.getInitialState(), patch);
}

function setUi(patch: Partial<ReturnType<typeof useAppsUi.getState>>): void {
  useAppsUi.setState(patch);
  Object.assign(useAppsUi.getInitialState(), patch);
}

beforeEach(() => {
  setApp({
    ...emptyState(),
    connection: "open",
    apps: Object.fromEntries(ALL_APPS.map((a) => [a.id, a])),
  });
  resetAppsUi();
  setUi({ ...uiInitial });
  resetAppsLoad("ready");
});

afterEach(() => {
  setApp(appInitial);
  setUi(uiInitial);
  resetAppsSource();
  resetAppsFixtures();
  clearDetailsSlots();
});

describe("rules", () => {
  test("the button has four states, and a first failed connect reads Try again", () => {
    expect(buttonState(notion)).toBe("connect");
    expect(buttonState({ ...notion, state: "connecting" })).toBe("connecting");
    expect(buttonState(linear)).toBe("connected");
    expect(buttonState(stripe)).toBe("reconnect");
    expect(buttonState({ ...stripe, state: "error" })).toBe("reconnect");
    expect(buttonState({ ...notion, state: "error", error: "No answer." })).toBe("tryAgain");
  });

  test("groups: Connected, This Mac, Online, Not available yet; pinned at open", () => {
    const pinned = linkedIds(ALL_APPS);
    expect([...pinned].sort()).toEqual(["linear", "stripe"]);
    expect(groupApps(ALL_APPS, pinned).map((g) => [g.group, g.apps.map((a) => a.id)])).toEqual([
      ["connected", ["linear", "stripe"]],
      ["mac", ["notes"]],
      ["online", ["notion"]],
      ["notAvailable", ["slack"]],
    ]);
    // Notion connected after the dialog opened stays in Online until it opens again.
    expect(groupOf({ ...notion, state: "connected" }, pinned)).toBe("online");
    expect(groupOf(app({ id: "c", name: "Wiki", kind: "custom" }), new Set())).toBe("connected");
  });

  test("search matches name and summary; chips filter by category", () => {
    expect(filterApps(ALL_APPS, ALL, "notion").map((a) => a.id)).toEqual(["notion"]);
    expect(filterApps(ALL_APPS, ALL, "create pages").map((a) => a.id)).toEqual(["notion"]);
    expect(filterApps(ALL_APPS, ALL, "nothing like this")).toEqual([]);
    expect(filterApps(ALL_APPS, "Projects", "").map((a) => a.id)).toEqual(["linear"]);
    expect(categories(ALL_APPS)).toEqual(["Business", "Productivity", "Projects"]);
  });

  test("a closed app gives the daemon's reason, or one from its availability", () => {
    expect(unavailableReason(slack)).toBe("Slack lets only approved apps connect.");
    expect(
      unavailableReason({ ...slack, reason: null, availability: "needs_client_file" }),
    ).toContain("client file");
    expect(unavailableReason(notion)).toBe("");
  });

  test("tools split into Can read and Can change; send always asks", () => {
    const tools = [
      tool({ name: "search", effect: "read", level: "always_allow" }),
      tool({ name: "send_mail", alwaysAsk: true }),
      tool({ name: "run", effect: "unknown" }),
    ];
    const split = splitTools(tools);
    expect(split.read.map((x) => x.name)).toEqual(["search"]);
    expect(split.change.map((x) => x.name)).toEqual(["run", "send_mail"]);
    expect(alwaysAsks(tools[1] as AppToolInfo)).toBe(true);
    expect(alwaysAsks(tools[0] as AppToolInfo)).toBe(false);
  });

  test("switching an app for a bot on null writes out the linked apps first", () => {
    const kivo = bot({ id: "b1", name: "Kivo", allowedAppIds: null });
    expect(nextAllowed(kivo, "linear", false, ["linear", "notes"])).toEqual(["notes"]);
    const scout = bot({ id: "b2", name: "Scout", allowedAppIds: ["notes"] });
    expect(nextAllowed(scout, "linear", true, ["linear", "notes"])).toEqual(["linear", "notes"]);
  });

  test("small helpers", () => {
    expect(categoryLabel("developer")).toBe("Developer");
    expect(categoryLabel("something")).toBe("Something");
    expect(nameList(["Kivo"])).toBe("Kivo");
    expect(nameList(["Kivo", "Scout"])).toBe("Kivo and Scout");
    expect(nameList(["Kivo", "Scout", "Ada"])).toBe("Kivo, Scout, and Ada");
    expect(appText(notion).examples).toHaveLength(3);
    expect(appText(app({ id: "x", name: "X" })).examples).toHaveLength(1);
    expect(validCustomUrl("https://example.com/mcp")).toBe(true);
    expect(validCustomUrl("http://127.0.0.1:3000/mcp")).toBe(true);
    expect(validCustomUrl("http://example.com/mcp")).toBe(false);
    expect(validCustomUrl("not a url")).toBe(false);
  });
});

describe("review fixes", () => {
  test("a custom address with a credential in it is refused before it is sent", () => {
    expect(customUrlProblem("https://example.com/mcp?page=2")).toBeNull();
    expect(customUrlProblem("https://user:pass@example.com/mcp")).toBe("credential");
    expect(customUrlProblem("https://user@example.com/mcp")).toBe("credential");
    expect(customUrlProblem("https://example.com/mcp?api_key=abc")).toBe("credential");
    expect(customUrlProblem("https://example.com/mcp?access-token=abc")).toBe("credential");
    expect(customUrlProblem("http://127.0.0.1:3000/mcp?sig=abc")).toBe("credential");
    expect(customUrlProblem("http://example.com/mcp")).toBe("invalid");
    expect(validCustomUrl("https://example.com/?api_key=abc")).toBe(false);
  });

  test("a first connect that failed is not linked", () => {
    expect(isLinked(app({ id: "a", name: "A", state: "error" }))).toBe(false);
    expect(isLinked(app({ id: "a", name: "A", state: "error", connectedAt: T0 }))).toBe(true);
    expect(isLinked(app({ id: "a", name: "A", state: "connecting" }))).toBe(true);
    expect(isLinked(app({ id: "a", name: "A" }))).toBe(false);
  });

  test("a tool that always asks never takes Always allow", () => {
    const send = { alwaysAsk: true } as AppToolInfo;
    expect(levelAllowed(send, "always_allow")).toBe(false);
    expect(levelAllowed(send, "ask_first")).toBe(true);
    expect(levelAllowed({ alwaysAsk: false } as AppToolInfo, "always_allow")).toBe(true);
  });

  test("only an https sign-in page opens", () => {
    expect(safeSignInUrl("https://example.com/authorize?state=1")).toBe(
      "https://example.com/authorize?state=1",
    );
    for (const bad of ["javascript:alert(1)", "http://example.com/", "about:blank", "nope"]) {
      expect(safeSignInUrl(bad)).toBeNull();
    }
    const opened: string[] = [];
    const g = globalThis as { open?: unknown };
    const before = g.open;
    g.open = (url: string) => {
      opened.push(url);
      return null;
    };
    try {
      expect(openSignIn("javascript:alert(1)")).toBe(false);
      expect(openSignIn("https://example.com/authorize")).toBe(true);
    } finally {
      g.open = before;
    }
    expect(opened).toEqual(["https://example.com/authorize"]);
  });

  test("connect opens the sign-in page in the tab from the click, and refuses http", async () => {
    const { setSocket } = await import("../../client/rpc");
    const connecting = { ...notion, state: "connecting" as const };
    let signInUrl = "https://notion.example/authorize?state=abc";
    setSocket({ request: () => Promise.resolve({ app: connecting, signInUrl }) } as never);
    const went: string[] = [];
    let closed = 0;
    const tab = {
      opener: {},
      closed: false,
      location: { replace: (url: string) => went.push(url) },
      close: () => {
        closed++;
      },
    };
    const opened: string[] = [];
    const g = globalThis as { open?: unknown };
    const before = g.open;
    g.open = (url: string) => {
      opened.push(url);
      return tab;
    };
    try {
      expect(await connectApp(notion)).toBe(true);
      expect(opened).toEqual(["about:blank"]);
      expect(tab.opener).toBeNull();
      expect(went).toEqual(["https://notion.example/authorize?state=abc"]);
      expect(useAppsUi.getState().signIn.notion).toBe(went[0]);

      // The address is forgotten once the app is no longer connecting.
      setApp({ apps: { notion: { ...notion, state: "connected", connectedAt: T0 } } });
      expect(useAppsUi.getState().signIn.notion).toBeUndefined();

      signInUrl = "http://notion.example/authorize";
      expect(await connectApp(notion)).toBe(false);
      expect(went.length).toBe(1);
      expect(closed).toBe(1);
      expect(useAppsUi.getState().signIn.notion).toBeUndefined();
      expect(useAppsUi.getState().failures.notion).toContain("https://");
    } finally {
      g.open = before;
      setSocket(null);
    }
  });

  test("the forced Apps fixtures end when the fixture flag is off", () => {
    const kept = new Map([["kivobot.fixtures.apps", "force"]]);
    const g = globalThis as { localStorage?: unknown };
    const before = g.localStorage;
    g.localStorage = {
      getItem: (k: string) => kept.get(k) ?? null,
      setItem: (k: string, v: string) => kept.set(k, v),
      removeItem: (k: string) => kept.delete(k),
    };
    try {
      // The fixture flag is never on outside a dev build.
      expect(forcedFixtures()).toBe(false);
      expect(kept.has("kivobot.fixtures.apps")).toBe(false);
    } finally {
      g.localStorage = before;
    }
  });
});

describe("AppRow", () => {
  const cases: Array<[AppInfo, string, string]> = [
    [notion, "connect", ">Connect<"],
    [{ ...notion, state: "connecting" }, "connecting", ">Connecting<"],
    [linear, "connected", ">Connected<"],
    [stripe, "reconnect", ">Reconnect<"],
  ];
  for (const [info, state, label] of cases) {
    test(`${state}: the label, the state, and the same fixed width`, () => {
      const out = html(<AppRow app={info} onOpen={noop} />);
      expect(out).toContain(`data-state="${state}"`);
      expect(out).toContain(label);
      expect(out).toContain("w-(--state-button-width)");
    });
  }

  test("Connected is a word and a check, not a colour", () => {
    const out = html(<AppRow app={linear} onOpen={noop} />);
    expect(out).toContain("Connected");
    expect(out).toContain("lucide-check");
    expect(out).toContain('aria-label="Linear is connected. Open details"');
  });

  test("Connecting says why the button waits", () => {
    const out = html(<AppRow app={{ ...notion, state: "connecting" }} onOpen={noop} />);
    expect(out).toContain('aria-disabled="true"');
    expect(out).toContain("Finish signing in");
  });

  test("a broken connection shows its reason in the row", () => {
    const out = html(<AppRow app={stripe} onOpen={noop} />);
    expect(out).toContain("Stripe ends a sign-in after 14 days.");
    expect(out).toContain("lucide-triangle-alert");
  });

  test("a failed connect shows the reason and Try again", () => {
    setUi({ failures: { notion: "The page did not answer." } });
    const failed = { ...notion, state: "error" as const, error: "The page did not answer." };
    const out = html(<AppRow app={failed} onOpen={noop} />);
    expect(out).toContain("Could not connect. The page did not answer.");
    expect(out).toContain(">Try again<");
  });

  test("a note from the gateway on an app that is not connected shows in the row", () => {
    const custom = app({
      id: "custom-wiki",
      name: "Wiki",
      kind: "custom",
      error: "This server needs a sign-in. Press Connect.",
    });
    const out = html(<AppRow app={custom} onOpen={noop} />);
    expect(out).toContain("This server needs a sign-in. Press Connect.");
    expect(out).toContain(">Connect<");
  });

  test("an app that is not available gives its reason and has no button", () => {
    const out = html(<AppRow app={slack} onOpen={noop} />);
    expect(out).toContain("Slack lets only approved apps connect.");
    expect(out).not.toContain("app-button-slack");
  });

  test("offline, the button is read only and says why", () => {
    setApp({ connection: "connecting" });
    const out = html(<AppRow app={notion} onOpen={noop} />);
    expect(out).toContain('aria-disabled="true"');
    expect(out).toContain("Waiting for KivoBot to reconnect.");
  });
});

describe("AppTile (T29)", () => {
  test("asks the daemon for the logo, and shows the fallback until it loads", () => {
    const out = html(<AppTile app={notion} />);
    expect(out).toContain('src="/app-icons/notion"');
    expect(out).toContain('data-logo="loading"');
    // The letter stays underneath while the logo loads, or for good when it cannot.
    expect(out).toContain(">N<");
  });

  test("a connector started by a command has no logo to ask for", () => {
    const custom = app({ id: "01JCUSTOM", name: "Team wiki", kind: "custom", host: null });
    expect(logoUrl(custom)).toBeNull();
    expect(html(<AppTile app={custom} />)).not.toContain("<img");
    expect(logoUrl({ ...custom, host: "wiki.example.com" })).toBe("/app-icons/01JCUSTOM");
  });

  test("a connected row marks its tile with a check badge", () => {
    expect(html(<AppRow app={linear} onOpen={noop} />)).toContain("app-tile-connected-linear");
    expect(html(<AppRow app={notion} onOpen={noop} />)).not.toContain("app-tile-connected-");
  });

  test("the badge ring takes the row's colour, also when the row is hovered", () => {
    const out = html(<AppRow app={linear} onOpen={noop} />);
    expect(out).toContain("hover:bg-surface-2 hover:[--tile-backdrop:var(--surface-2)]");
    expect(out).toContain("var(--tile-backdrop,var(--surface-1))");
  });

  test("a site's 96 px icon sits inside the tile; a full 128 px logo fills it", () => {
    expect(logoIsInset(96, 96)).toBe(true);
    expect(logoIsInset(96, 40)).toBe(true);
    expect(logoIsInset(128, 128)).toBe(false);
    // A picture with no size yet is not moved.
    expect(logoIsInset(0, 0)).toBe(false);
  });

  test("a tile given another app starts over with that app's logo", () => {
    // The inner tile is keyed by the logo's address, so React remounts it and its state.
    expect(AppTile({ app: notion }).key).toBe("/app-icons/notion");
    expect(AppTile({ app: linear }).key).toBe("/app-icons/linear");
  });
});

describe("AppList", () => {
  test("the groups, the closed group, and Add a custom connector at the end", () => {
    const out = html(<AppList state={ready()} pinned={linkedIds(ALL_APPS)} />);
    expect(out).toContain("Search apps");
    expect(out).toContain('data-testid="apps-group-connected"');
    expect(out).toContain('data-testid="apps-group-mac"');
    expect(out).toContain('data-testid="apps-group-online"');
    expect(out).toContain("Not available yet (1)");
    // The closed group starts closed.
    expect(out).toMatch(/<details class="group" data-testid="apps-group-notAvailable">/);
    expect(out.lastIndexOf("Add a custom connector")).toBeGreaterThan(
      out.indexOf("Not available yet"),
    );
  });

  test("no match: No apps match, with Add a custom connector", () => {
    setUi({ query: "zzzz" });
    const out = html(<AppList state={ready()} pinned={new Set()} />);
    expect(out).toContain("No apps match");
    expect(out).toContain("Add a custom connector");
    expect(out).toContain("Clear search");
  });

  test("loading and error states", () => {
    expect(
      html(<AppList state={{ ...ready([]), status: "loading" }} pinned={new Set()} />),
    ).toContain("Loading apps");
    const out = html(
      <AppList state={{ ...ready([]), status: "error", error: "internal" }} pinned={new Set()} />,
    );
    expect(out).toContain("Could not load the apps. internal");
    expect(out).toContain("Retry");
  });
});

describe("AppDetail", () => {
  test("what it does, three examples, the server and address, and the bots", () => {
    setApp({ bots: { b1: bot({ id: "b1", name: "Kivo", allowedAppIds: null }) } });
    const out = html(<AppDetail app={linear} />);
    expect(out).toContain("What it does");
    expect(out).toContain("Try asking");
    expect(out.match(/rounded-card bg-surface-2 px-3 py-2 text-small/g)).toHaveLength(3);
    expect(out).toContain("Linear runs this server.");
    expect(out).toContain("mcp.linear.com");
    expect(out).toContain("Bots that may use Linear");
    expect(out).toContain("Kivo may use Linear");
    expect(out).toContain("Disconnect");
  });

  test("a Mac app explains the macOS prompt and the program it names", () => {
    const out = html(<AppDetail app={notes} />);
    expect(out).toContain("macOS asks first");
    expect(out).toContain("usually Terminal");
    expect(out).toContain("KivoBot runs this on this Mac.");
  });

  test("a broken sign-in says so, and connecting offers Cancel", () => {
    expect(html(<AppDetail app={stripe} />)).toContain("Stripe needs you to sign in again.");
    setUi({ signIn: { notion: "https://example.com/sign-in" } });
    const out = html(<AppDetail app={{ ...notion, state: "connecting" }} />);
    expect(out).toContain("Finish signing in on Notion&#x27;s page");
    expect(out).toContain("Open the sign-in page again");
    expect(out).toContain(">Cancel<");
  });

  test("GitHub asks for a token in a password field", () => {
    const github = app({ id: "github", name: "GitHub", category: "Code" });
    const out = html(<AppDetail app={github} />);
    expect(out).toContain("Personal access token");
    expect(out).toContain('type="password"');
    expect(out).not.toContain('data-testid="app-button-github"');
  });

  test("a custom connector can be removed", () => {
    const custom = app({ id: "custom-wiki", name: "Wiki", kind: "custom", state: "connected" });
    const out = html(<AppDetail app={custom} />);
    expect(out).toContain("You added this server.");
    expect(out).toContain("Remove connector");
  });
});

describe("ToolLevelList", () => {
  const tools = [
    tool({ name: "search_mail", title: "Search mail", effect: "read", level: "always_allow" }),
    tool({ name: "draft_message", title: "Prepare a draft" }),
    tool({ name: "send_mail", title: "Send mail", alwaysAsk: true }),
  ];
  const mail = app({ id: "mail", name: "Mail", kind: "mac", state: "connected" });

  test("Can read and Can change, a level per tool", () => {
    const out = html(
      <ToolLevelList
        app={mail}
        load={{ status: "ready", tools }}
        readOnly={false}
        onLevel={async () => {}}
      />,
    );
    expect(out).toContain("Can read");
    expect(out).toContain("Can change");
    expect(out.indexOf("Search mail")).toBeLessThan(out.indexOf("Can change"));
    expect(out).toContain("Level for Prepare a draft");
    for (const level of ["Always allow", "Ask first", "Blocked"]) expect(out).toContain(level);
  });

  test("send mail cannot be set to Always allow, and the control says why", () => {
    const out = html(
      <ToolLevelList
        app={mail}
        load={{ status: "ready", tools }}
        readOnly={false}
        onLevel={async () => {}}
      />,
    );
    expect(out).toMatch(/disabled=""[^>]*data-testid="level-send_mail-always_allow"/);
    expect(out).not.toMatch(/disabled=""[^>]*data-testid="level-draft_message-always_allow"/);
    expect(out).toContain("Sending mail or a message cannot be set to Always allow.");
  });

  test("an online app lists its tools after connecting", () => {
    const out = html(
      <ToolLevelList
        app={notion}
        load={{ status: "error", error: "not connected", retry: noop }}
        readOnly={false}
        onLevel={async () => {}}
      />,
    );
    expect(out).toContain("Notion lists its tools once you connect.");
  });
});

describe("CustomConnectorForm", () => {
  test("a name, a web address with an optional token, the trust warning", () => {
    const out = html(<CustomConnectorForm />);
    expect(out).toContain("Add only a server you trust.");
    expect(out).toContain(">Name<");
    expect(out).toContain("Web address");
    expect(out).toContain("A command on this Mac");
    expect(out).toContain("Token (optional)");
    // The token field is a password field that starts empty.
    expect(out).toMatch(/type="password"[^>]*value=""/);
    expect(out).toContain("never shows it again");
    expect(out).toContain("Add connector");
  });
});

describe("Apps depth (T45)", () => {
  test("the list offers Find more apps, and an empty search offers the registry", () => {
    expect(html(<AppList state={ready()} pinned={new Set()} />)).toContain("Find more apps");
    setUi({ query: "wiki" });
    const out = html(<AppList state={ready()} pinned={new Set()} />);
    expect(out).toContain("Search the MCP registry for “wiki”");
  });

  test("the registry view starts with the Apps search and warns about trust", () => {
    setUi({ query: "notes" });
    const out = html(<RegistryView />);
    expect(out).toContain("Find more apps");
    expect(out).toContain("Anyone can publish there");
    expect(out).toContain('value="notes"');
    expect(out).toContain("Search the MCP registry");
  });

  test("a registry server opens the custom form with its name and address", () => {
    const out = html(
      <CustomConnectorForm
        prefill={{
          name: "Example Notes",
          url: "https://notes.example.com/mcp",
          registryName: "com.example/notes",
          needsToken: true,
        }}
      />,
    );
    expect(out).toContain('value="Example Notes"');
    expect(out).toContain('value="https://notes.example.com/mcp"');
    expect(out).toContain("From the MCP registry: com.example/notes");
    expect(out).toContain("This server asks for a token.");
    // Back goes to the registry, not the list.
    expect(out).toContain(">Find more apps<");
  });

  test("an address with a part to fill in is refused before it is sent", () => {
    expect(customUrlProblem("https://{tenant}.example.com/mcp")).toBe("placeholder");
    expect(customUrlProblem("https://example.com/{id}/mcp")).toBe("placeholder");
    expect(customUrlProblem("https://example.com/mcp")).toBeNull();
  });

  test("an app that needs a client: a client id form and the client file", () => {
    const vercel = app({
      id: "vercel",
      name: "Vercel",
      availability: "needs_client_file",
      needsClient: true,
      reason: "Vercel accepts only apps that publish a client file.",
    });
    const out = html(<AppDetail app={vercel} />);
    expect(out).toContain("Sign-in registration");
    expect(out).toContain("A client id you registered");
    expect(out).toContain("http://127.0.0.1/callback");
    expect(out).toContain("KivoBot&#x27;s client file");
    expect(out).toContain("/oauth/client.json");
    // Another app shows none of it.
    expect(html(<AppDetail app={linear} />)).not.toContain("Sign-in registration");
    const saved = html(<ClientSetup app={{ ...vercel, clientId: "kb-1" }} readOnly={false} />);
    expect(saved).toContain('value="kb-1"');
    expect(saved).toContain("Remove client id");
  });

  test("the client file address must be HTTPS with a path", () => {
    expect(validFileUrl("https://example.com/kivobot/client.json")).toBe(true);
    expect(validFileUrl("https://example.com/")).toBe(false);
    expect(validFileUrl("http://example.com/c.json")).toBe(false);
    expect(validFileUrl("nope")).toBe(false);
  });

  test("fixture mode answers the registry and client ids offline", async () => {
    setAppsFixtureMode(true);
    const { setSocket } = await import("../../client/rpc");
    setSocket({
      request: () => Promise.reject(new RequestError({ code: "not_implemented", message: "" })),
    } as never);
    const found = await appsCall("apps.registrySearch", { query: "wiki" });
    expect(found.servers.map((s) => s.name)).toEqual(["com.example/wiki"]);
    await appsCall("apps.list", {});
    const vercel = await appsCall("apps.setClientId", { appId: "vercel", clientId: "kb" });
    expect(vercel.availability).toBe("available");
    const back = await appsCall("apps.setClientId", { appId: "vercel", clientId: null });
    expect(back.availability).toBe("needs_client_file");
    expect((await appsCall("apps.clientFile", {})).status).toBe("not_set");
    setSocket(null);
  });
});

describe("ConnectCard and BotAppsList", () => {
  const note = (ref: string | null): NoteItem => ({
    ...examples.items.note,
    note: "app_connect",
    text: "I need Notion to read the roadmap.",
    ref,
  });
  const kivo = bot({ id: "b1", name: "Kivo", allowedAppIds: ["linear"] });

  test("the card names the bot and the app and has Connect", () => {
    const out = html(<ConnectCard item={note("notion")} context={{ botId: "b1", bot: kivo }} />);
    expect(out).toContain("Kivo asks to use Notion");
    expect(out).toContain("I need Notion to read the roadmap.");
    expect(out).toContain('data-testid="app-button-notion"');
    expect(out).toContain(">Connect<");
  });

  test("a broken app shows as a notice in the chat with Reconnect", () => {
    const out = html(<ConnectCard item={note("stripe")} context={{ botId: "b1", bot: kivo }} />);
    expect(out).toContain("Stripe needs you");
    expect(out).toContain(">Reconnect<");
  });

  test("an unknown app offers Open Apps", () => {
    const out = html(<ConnectCard item={note("nope")} context={{ botId: "b1", bot: kivo }} />);
    expect(out).toContain("This app is not in the list.");
  });

  test("the bot's Apps list: a switch per linked app, broken ones marked", () => {
    const out = html(<BotAppsList bot={kivo} readOnly={false} />);
    expect(out).toContain("Kivo may use Linear");
    expect(out).toContain("Kivo may use Stripe");
    expect(out).not.toContain("Kivo may use Notion");
    expect(out).toContain("Needs sign-in");
    expect(out).toMatch(/aria-checked="true"[^>]*data-testid="bot-app-switch-linear"/);
    expect(out).toMatch(/aria-checked="false"[^>]*data-testid="bot-app-switch-stripe"/);
  });

  test("no linked apps: one line and Open Apps", () => {
    setApp({ apps: { notion: notion } });
    const out = html(<BotAppsList bot={kivo} readOnly />);
    expect(out).toContain("No apps connected yet.");
    expect(out).toContain("Open Apps");
  });

  test("the Apps button marks a broken app", () => {
    expect(html(<AppsButton variant="sidebar" />)).toContain('aria-label="Apps, one needs you"');
    setApp({ apps: { notion: notion } });
    expect(html(<AppsButton variant="bottomBar" />)).toContain('aria-label="Apps"');
  });
});

describe("fixture source", () => {
  test("falls back to fixtures only when the daemon answers not_implemented", async () => {
    setAppsFixtureMode(true);
    const { setSocket } = await import("../../client/rpc");
    let asked = 0;
    setSocket({
      request: () => {
        asked++;
        return Promise.reject(new RequestError({ code: "not_implemented", message: "later" }));
      },
    } as never);
    const r = await appsCall("apps.list", {});
    expect(r.apps.length).toBe(fixtureApps().length);
    expect(asked).toBe(1);
    // Fixtures off: the daemon's error comes through.
    resetAppsSource();
    setAppsFixtureMode(false);
    await expect(appsCall("apps.list", {})).rejects.toThrow();
    setSocket(null);
  });

  test("fixture connect: Connecting, then Connected; send cannot be Always allow", async () => {
    setAppsFixtureMode(true);
    const { setSocket } = await import("../../client/rpc");
    setSocket({
      request: () => Promise.reject(new RequestError({ code: "not_implemented", message: "" })),
    } as never);
    const r = await appsCall("apps.connect", { appId: "notion" });
    expect(r.app.state).toBe("connecting");
    expect(r.signInUrl).not.toBeNull();
    expect(useAppStore.getState().apps.notion?.state).toBe("connecting");
    await new Promise((resolve) => setTimeout(resolve, FIXTURE_SIGN_IN_MS + 50));
    expect(useAppStore.getState().apps.notion?.state).toBe("connected");
    await expect(
      appsCall("apps.setToolLevel", { appId: "mail", tool: "send_mail", level: "always_allow" }),
    ).rejects.toThrow("Sending always asks first.");
    setSocket(null);
  });
});
