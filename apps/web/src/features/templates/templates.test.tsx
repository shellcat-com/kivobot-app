import { beforeEach, describe, expect, test } from "bun:test";
import type { BotTemplate, Connection } from "@kivobot/contracts";
import { examples } from "@kivobot/contracts/examples";
import { renderToStaticMarkup } from "react-dom/server";
import { useAppStore } from "../../hooks";
import { emptyState } from "../../state/types";
import { getSlot } from "../shell/slots";
import { filterTemplates } from "./filter";
import { oneAtATime } from "./oneAtATime";
import { scheduleWords } from "./schedule";
import { TemplateDetail } from "./TemplateDetail";
import { TemplateList } from "./TemplateList";
import { TemplateRow } from "./TemplateRow";
import type { TemplatesState } from "./useTemplates";

const html = (node: React.ReactNode) => renderToStaticMarkup(node);
const noop = () => {};

function template(over: Partial<BotTemplate> & Pick<BotTemplate, "id" | "name">): BotTemplate {
  return {
    category: "work",
    avatar: { shape: "crane", color: "indigo" },
    summary: "Does a job.",
    description: "Does a job well.",
    examples: ["One.", "Two.", "Three."],
    job: "Do the job.",
    instructions: "a\nb\nc\nd\ne",
    starterMemory: "# Job\n",
    routines: [],
    firstMessage: `Hi, I'm ${over.name}.`,
    modelNote: "Any model works.",
    ...over,
  };
}

const ALL: BotTemplate[] = [
  template({ id: "developer", name: "Developer", category: "code", summary: "Writes code." }),
  template({
    id: "researcher",
    name: "Researcher",
    category: "research",
    summary: "Looks things up on the web.",
  }),
  template({
    id: "morning-brief",
    name: "Morning Brief",
    category: "personal",
    summary: "Sums up your morning.",
    routines: [{ name: "Morning brief", instruction: "Write it.", cron: "0 8 * * *" }],
  }),
  template({ id: "writer", name: "Writer", category: "writing", summary: "Drafts documents." }),
];

const ready: Connection = { ...examples.connection, id: "claude", state: "connected" };
const signedOut: Connection = {
  ...examples.connection,
  id: "codex",
  label: "Codex",
  kind: "codex",
  state: "needs_sign_in",
};

const listProps = {
  online: true,
  query: "",
  onQuery: noop,
  category: "all" as const,
  onCategory: noop,
  onPick: noop,
};
const readyState = (templates: BotTemplate[] = ALL): TemplatesState & { retry: () => void } => ({
  status: "ready",
  templates,
  error: null,
  retry: noop,
});

beforeEach(() => {
  useAppStore.setState({
    ...emptyState(),
    connection: "open",
    ready: true,
    connections: { claude: ready, codex: signedOut },
  });
});

describe("filtering (master plan 8.8)", () => {
  test("all shows every template, in order", () => {
    expect(filterTemplates(ALL, "all", "").map((x) => x.id)).toEqual([
      "developer",
      "researcher",
      "morning-brief",
      "writer",
    ]);
  });
  test("a chip shows one category", () => {
    expect(filterTemplates(ALL, "code", "").map((x) => x.id)).toEqual(["developer"]);
    expect(filterTemplates(ALL, "writing", "").map((x) => x.id)).toEqual(["writer"]);
  });
  test("search reads the name and the summary, ignoring case", () => {
    expect(filterTemplates(ALL, "all", "RESEARCH").map((x) => x.id)).toEqual(["researcher"]);
    expect(filterTemplates(ALL, "all", "web").map((x) => x.id)).toEqual(["researcher"]);
    expect(filterTemplates(ALL, "all", "morning").map((x) => x.id)).toEqual(["morning-brief"]);
  });
  test("every word must match, and the description is not searched", () => {
    expect(filterTemplates(ALL, "all", "looks web").map((x) => x.id)).toEqual(["researcher"]);
    expect(filterTemplates(ALL, "all", "looks code")).toEqual([]);
    expect(filterTemplates(ALL, "all", "well")).toEqual([]);
  });
  test("a chip and a search work together", () => {
    expect(filterTemplates(ALL, "code", "web")).toEqual([]);
    expect(filterTemplates(ALL, "research", "web").map((x) => x.id)).toEqual(["researcher"]);
  });
});

describe("the gallery list: every state (master plan 5.2, Template gallery row)", () => {
  test("loading: skeleton rows with words", () => {
    const out = html(
      <TemplateList
        {...listProps}
        state={{ status: "loading", templates: null, error: null, retry: noop }}
      />,
    );
    expect(out).toContain("Loading templates");
    expect(out).toContain('role="status"');
    expect(out).not.toContain("template-row-");
  });

  test("loading while the daemon is unreachable says so", () => {
    const out = html(
      <TemplateList
        {...listProps}
        online={false}
        state={{ status: "loading", templates: null, error: null, retry: noop }}
      />,
    );
    expect(out).toContain("Waiting for KivoBot to reconnect.");
  });

  test("error: the reason and a Retry button", () => {
    const out = html(
      <TemplateList
        {...listProps}
        state={{ status: "error", templates: null, error: "Socket closed.", retry: noop }}
      />,
    );
    expect(out).toContain("Could not load the templates. Socket closed.");
    expect(out).toContain('role="alert"');
    expect(out).toContain(">Retry</button>");
  });

  test("empty search: 'No templates match', with a way back", () => {
    const out = html(<TemplateList {...listProps} query="zzz" state={readyState()} />);
    expect(out).toContain("No templates match");
    expect(out).toContain("Clear search");
    expect(out).not.toContain("template-row-");
    // An empty category with no search offers no Clear button.
    expect(html(<TemplateList {...listProps} state={readyState([])} />)).not.toContain(
      "Clear search",
    );
  });

  test("ready: two-column list, an Add button for every row, and the six chips", () => {
    const out = html(<TemplateList {...listProps} state={readyState()} />);
    expect(out).toContain("grid-cols-2");
    // Layout comes from the width classes and colour from tokens: no one-off values.
    expect(out).not.toContain("min-[");
    expect(out).toMatch(/data-testid="template-chip-work" class="[^"]*hover:bg-surface-3"/);
    expect(out.match(/data-testid="template-row-/g)).toHaveLength(4);
    for (const name of ["Developer", "Researcher", "Morning Brief", "Writer"]) {
      expect(out).toContain(`aria-label="Add ${name}"`);
    }
    for (const chip of ["All", "Work", "Code", "Research", "Writing", "Personal"]) {
      expect(out).toContain(`>${chip}</button>`);
    }
    expect(out).toContain('aria-pressed="true"');
    expect(out).toContain('type="search"');
    expect(out).toContain("Search templates");
  });

  test("the selected chip is marked in more than colour", () => {
    const out = html(<TemplateList {...listProps} category="code" state={readyState()} />);
    expect(out.match(/aria-pressed="true"/g)).toHaveLength(1);
    expect(out).toContain('data-testid="template-chip-code"');
    expect(out.match(/data-testid="template-row-/g)).toHaveLength(1);
  });

  test("a row has the avatar, the name, the summary, and one Add button", () => {
    const researcher = ALL[1] as BotTemplate;
    const out = html(<TemplateRow template={researcher} onPick={noop} />);
    expect(out).toContain("Researcher");
    expect(out).toContain("Looks things up on the web.");
    expect(out.match(/<button/g)).toHaveLength(1);
    expect(out).toContain('aria-describedby="');
  });
});

describe("the detail view (master plan 8.8)", () => {
  const detail = (tpl: BotTemplate, over: Partial<Parameters<typeof TemplateDetail>[0]> = {}) =>
    html(
      <TemplateDetail
        template={tpl}
        connections={[ready, signedOut]}
        online
        onCreate={async () => {}}
        onBack={noop}
        onOpenProviders={noop}
        {...over}
      />,
    );

  test("shows what it does, three example requests, the model note, and Create bot", () => {
    const out = detail(ALL[1] as BotTemplate);
    expect(out).toContain("What it does");
    expect(out).toContain("Does a job well.");
    expect(out).toContain("Try asking");
    for (const example of ["One.", "Two.", "Three."]) expect(out).toContain(example);
    expect(out).toContain("Which model suits it");
    expect(out).toContain("Any model works.");
    expect(out).toContain("Runs on");
    expect(out).toContain(">Create bot</button>");
    expect(out).toContain(">Back</button>");
  });

  test("the name and the look are filled in from the template", () => {
    const out = detail(ALL[1] as BotTemplate);
    expect(out).toContain('value="Researcher"');
    // The name is the first thing to change, so the keyboard starts there. It is valid, and
    // no server error is shown before a create was tried.
    expect(out).toMatch(/<input[^>]*autofocus[^>]*data-testid="template-name"/i);
    expect(out).not.toContain('aria-invalid="true"');
    expect(out).not.toContain('role="alert"');
    expect(out).toContain(">Change look</button>");
    expect(out).toContain("Researcher says hello first and asks what it needs.");
  });

  test("routines are listed, in words, marked off until you turn them on", () => {
    const out = detail(ALL[2] as BotTemplate);
    expect(out).toContain("Routines");
    expect(out).toContain("Morning brief");
    expect(out).toContain("At 08:00 AM");
    expect(out).toContain("Off until you turn it on");
  });

  test("a template with no routines has no routines section", () => {
    const out = detail(ALL[0] as BotTemplate);
    expect(out).not.toContain("Routines");
    expect(out).not.toContain("Off until you turn it on");
  });

  test("Create is disabled, with a reason, when the daemon is unreachable", () => {
    const out = detail(ALL[0] as BotTemplate, { online: false });
    expect(out).toContain('aria-disabled="true"');
    expect(out).toContain("Waiting for KivoBot to reconnect.");
  });

  test("with no provider ready, Create is disabled and Open Providers is offered", () => {
    const out = detail(ALL[0] as BotTemplate, { connections: [signedOut] });
    expect(out).toContain("No provider is ready yet.");
    expect(out).toContain("Open Providers");
    expect(out).toContain("Pick a provider that is ready.");
  });

  test("with a ready provider, Create is enabled", () => {
    // A static render has no effects, so the first provider is chosen on the first render.
    const out = detail(ALL[0] as BotTemplate);
    const create = out.match(/<button[^>]*data-testid="template-create"[^>]*>/)?.[0] ?? "";
    expect(create).not.toContain('aria-disabled="true"');
  });
});

describe("Create bot runs once", () => {
  test("a second call while the first is still running does nothing", async () => {
    const runOne = oneAtATime();
    let made = 0;
    let finish = noop;
    const first = runOne(async () => {
      made += 1;
      await new Promise<void>((resolve) => {
        finish = resolve;
      });
    });
    const second = await runOne(async () => {
      made += 1;
    });
    expect(second).toBe(false);
    expect(made).toBe(1);
    finish();
    expect(await first).toBe(true);

    // After it ends, the user can try again, also when the first one failed.
    await expect(runOne(() => Promise.reject(new Error("no")))).rejects.toThrow("no");
    expect(await runOne(async () => {})).toBe(true);
  });
});

describe("schedule words", () => {
  test("a cron reads as words", () => {
    expect(scheduleWords("0 8 * * *")).toBe("At 08:00 AM");
    expect(scheduleWords("0 9 * * 1-5")).toBe("At 09:00 AM, Monday through Friday");
    expect(scheduleWords("0 16 * * 5")).toBe("At 04:00 PM, only on Friday");
  });
  test("a bad cron falls back to the text itself", () => {
    expect(scheduleWords("not a cron")).toBe("not a cron");
  });
});

describe("registering with the shell (master plan 8.8)", () => {
  test("register fills the templateGallery slot and adds the palette command", async () => {
    await import("./register");
    const { TemplateGallery } = await import("./TemplateGallery");
    expect(getSlot("templateGallery")).toBe(TemplateGallery);

    const { templateCommands } = await import("./register");
    expect(templateCommands()).toMatchObject([
      {
        id: "template-gallery",
        group: "actions",
        label: "Start from a template",
        needsDaemon: true,
      },
    ]);
  });

  test("the gallery draws nothing while closed", () => {
    const { TemplateGallery } = require("./TemplateGallery") as typeof import("./TemplateGallery");
    expect(html(<TemplateGallery open={false} onOpenChange={noop} onCreated={noop} />)).toBe("");
  });
});
