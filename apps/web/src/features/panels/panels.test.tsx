import { afterAll, afterEach, beforeEach, describe, expect, test } from "bun:test";
import type { Bot, Connection, Item, PermissionRule, Routine, RpcMethod } from "@kivobot/contracts";
import { examples } from "@kivobot/contracts/examples";
import { renderToStaticMarkup } from "react-dom/server";
import { setSocket } from "../../client/rpc";
import { type KivoSocket, RequestError } from "../../client/socket";
import { t } from "../../copy/en";
import { useAppStore } from "../../hooks";
import { emptyState } from "../../state/types";
import { getSlot } from "../shell";
import { ActivityView, type RunLoad } from "./activity/ActivityTab";
import { resetPanelFixtures } from "./data/fixtures";
import { panelCall, setFixtureMode } from "./data/source";
import {
  checkFolder,
  checkName,
  DetailsSkeleton,
  DetailsTab,
  UsageView,
} from "./details/DetailsTab";
import { FullAutoWarning, fullAutoConfirmed } from "./details/FullAutoWarning";
import { modeAvailability, PermissionModePicker } from "./details/PermissionModePicker";
import { RulesList } from "./details/RulesList";
import { switchTargets } from "./details/RunsOn";
import { MemoryFileView } from "./memory/MemoryTab";
import { PanelFrame } from "./PanelFrame";
import { checkDraft, draftFrom } from "./routines/RoutineEditor";
import { HistoryList, RoutinesView, routineLine } from "./routines/RoutinesTab";
import { clearDetailsSlots, draftKey, registerDetailsSlot, tabForSection, usePanel } from "./store";
import "./register";
import { changedElsewhere, durationWords, ruleCoverage, runSteps } from "./logic/words";

const html = (node: React.ReactNode) => renderToStaticMarkup(node);
const bot: Bot = { ...examples.bot, id: "kivo", name: "Kivo", connectionId: "claude" };
const other: Bot = {
  ...examples.bot,
  id: "res",
  name: "Researcher",
  isPrimary: false,
  connectionId: "claude",
};
const claude: Connection = {
  ...examples.connection,
  id: "claude",
  label: "Claude Code",
  state: "connected",
};
const codex: Connection = {
  ...examples.connection,
  id: "codex",
  label: "Codex",
  kind: "codex",
  state: "connected",
};
const signedOut: Connection = { ...codex, id: "grok", label: "Grok", state: "needs_sign_in" };
const NOW = new Date("2026-11-23T15:00:00.000Z");
const noop = async () => {};

// A static render reads the store's initial state (zustand's server snapshot), so the
// state is written there as well, as the chat tests do. afterAll puts the original back.
const initial = { ...useAppStore.getInitialState() };

function seedStore(connection: "open" | "reconnecting" = "open", fullAutoAllowed = false) {
  const next = {
    ...emptyState(),
    connection: connection as never,
    ready: true,
    settings: { ...examples.settings, fullAutoAllowed, timeZone: "UTC" },
    bots: { kivo: bot, res: other },
    connections: { claude, codex, grok: signedOut },
  };
  useAppStore.setState(next);
  Object.assign(useAppStore.getInitialState(), next);
}

function patchStore(patch: Partial<ReturnType<typeof useAppStore.getState>>) {
  useAppStore.setState(patch);
  Object.assign(useAppStore.getInitialState(), patch);
}

/** A socket that answers from a table, and `not_implemented` for the rest. */
function fakeSocket(answers: Partial<Record<RpcMethod, (p: unknown) => unknown>>): string[] {
  const calls: string[] = [];
  setSocket({
    request: (method: RpcMethod, params: unknown) => {
      calls.push(method);
      const answer = answers[method];
      if (answer) return Promise.resolve(answer(params));
      return Promise.reject(new RequestError({ code: "not_implemented", message: "Not built." }));
    },
  } as unknown as KivoSocket);
  return calls;
}

beforeEach(() => {
  seedStore();
  clearDetailsSlots();
  resetPanelFixtures();
  setFixtureMode(null);
});
afterEach(() => {
  setSocket(null);
  setFixtureMode(null);
});
afterAll(() => {
  Object.assign(useAppStore.getInitialState(), initial);
  useAppStore.setState(initial);
});

describe("the panel frame (8.1, 8.11)", () => {
  test("registers in the shell's panel slot", () => {
    expect(getSlot("panel")).toBe(PanelFrame);
  });

  test("beside the chat from 1200 px, over it from 840 px, a sheet below", () => {
    const wide = html(<PanelFrame botId="kivo" layout="wide" onClose={() => {}} />);
    expect(wide).toContain('data-layout="wide"');
    expect(wide).toContain("border-l");
    expect(wide).toContain('aria-label="Kivo&#x27;s details"');
    const medium = html(<PanelFrame botId="kivo" layout="medium" onClose={() => {}} />);
    expect(medium).toContain("absolute inset-y-0 right-0");
    const narrow = html(<PanelFrame botId="kivo" layout="narrow" onClose={() => {}} />);
    expect(narrow).toContain('role="dialog"');
    expect(narrow).toContain('aria-modal="true"');
    expect(narrow).toContain("rounded-t-sheet");
  });

  test("four tabs in a labelled tab list, the open one selected", () => {
    const out = html(<PanelFrame botId="kivo" layout="wide" onClose={() => {}} />);
    expect(out).toContain('role="tablist"');
    expect(out).toContain('aria-label="Details sections"');
    for (const name of ["Details", "Activity", "Routines", "Memory"])
      expect(out).toContain(`>${name}<`);
    expect(out.match(/role="tab"/g)?.length).toBe(4);
    expect(out).toMatch(/aria-selected="true"[^>]*data-testid="panel-tab-details"/);
  });

  test("the sheet holds its content in a focus scope; the side panel does not", () => {
    // Radix's FocusScope draws a container that takes focus itself (tabindex -1). The Tab
    // loop runs in the browser: tests/e2e/t15-polish.e2e.ts.
    const narrow = html(<PanelFrame botId="kivo" layout="narrow" onClose={() => {}} />);
    const wide = html(<PanelFrame botId="kivo" layout="wide" onClose={() => {}} />);
    expect(narrow).toMatch(/aria-modal="true"[^>]*>\s*<div tabindex="-1"/);
    expect(wide).not.toContain('tabindex="-1" class="flex min-h-0 flex-1 flex-col"');
  });

  test("unsaved text is kept by bot and field, apart from the open tab", () => {
    const panel = usePanel.getState();
    const key = draftKey("kivo", "instructions");
    panel.setDraft(key, { value: "Be brief.", base: "" });
    panel.setDraft(draftKey("res", "instructions"), { value: "Cite sources.", base: "" });
    panel.setTab("memory");
    panel.setTab("details");
    expect(usePanel.getState().drafts[key]).toEqual({ value: "Be brief.", base: "" });
    expect(usePanel.getState().drafts[draftKey("res", "instructions")]?.value).toBe(
      "Cite sources.",
    );
    panel.setDraft(key, null);
    expect(key in usePanel.getState().drafts).toBe(false);
    panel.setDraft(draftKey("res", "instructions"), null);
  });

  test("New routine waits for the Routines tab, which takes it once", () => {
    const panel = usePanel.getState();
    panel.setTab("details");
    panel.askNewRoutine();
    expect(usePanel.getState().tab).toBe("routines");
    expect(usePanel.getState().pendingNewRoutine).toBe(true);
    expect(panel.takeNewRoutine()).toBe(true);
    expect(panel.takeNewRoutine()).toBe(false);
    panel.setTab("details");
  });

  test("an open routine editor and its draft are kept for each bot", () => {
    const panel = usePanel.getState();
    const draft = { ...draftFrom(null, "UTC", NOW), name: "Check" };
    panel.setRoutineEdit("kivo", { routineId: null, draft });
    expect(usePanel.getState().routineEdits.kivo?.draft?.name).toBe("Check");
    expect(usePanel.getState().routineEdits.res).toBeUndefined();
    panel.setRoutineEdit("kivo", null);
    expect(usePanel.getState().routineEdits).toEqual({});
  });

  test("a section from another feature opens the right tab", () => {
    expect(tabForSection("runsOn")).toBe("details");
    expect(tabForSection("memory")).toBe("memory");
    expect(tabForSection(null)).toBeNull();
  });
});

describe("Details tab (5.2 Details row)", () => {
  test("loading: a skeleton with words for screen readers", () => {
    const out = html(<DetailsSkeleton />);
    expect(out).toContain('data-testid="details-loading"');
    expect(out).toContain('role="status"');
    patchStore({ settings: null });
    expect(html(<DetailsTab bot={bot} />)).toContain('data-testid="details-loading"');
  });

  test("success: every part of the packet is there", () => {
    const out = html(<DetailsTab bot={{ ...bot, instructions: "Keep it short." }} />);
    for (const text of [
      "Name",
      "Avatar",
      "Job",
      "Instructions",
      "Keep it short.",
      "Can ask other bots",
      "Runs on",
      "Claude Code",
      "Permissions",
      "Read only",
      "Ask first",
      "Auto edit",
      "Full auto",
      "Folder path",
      "Load project instructions",
      "Saved permissions",
      "Last run",
      "Start a new conversation",
      "Delete bot",
    ]) {
      expect(out, text).toContain(text);
    }
    expect(out).not.toContain('data-testid="panel-read-only"');
  });

  test("daemon unreachable: read only, with the reason", () => {
    seedStore("reconnecting");
    const out = html(<DetailsTab bot={bot} />);
    expect(out).toContain('data-testid="panel-read-only"');
    expect(out).toContain(t("panels.offline"));
    expect(out).toMatch(
      /data-testid="details-name"[^>]*disabled|disabled=""[^>]*data-testid="details-name"/,
    );
  });

  test("the three slots are empty until a feature fills them", () => {
    let out = html(<DetailsTab bot={bot} />);
    expect(out).not.toContain("details-slot-");
    registerDetailsSlot("apps", () => <p>Connected apps here</p>);
    registerDetailsSlot("sharedWith", () => <p>Grants here</p>);
    registerDetailsSlot("helpers", () => <p>Helpers here</p>);
    out = html(<DetailsTab bot={bot} />);
    expect(out).toContain('data-testid="details-slot-apps"');
    expect(out).toContain('data-testid="details-slot-sharedWith"');
    expect(out).toContain('data-testid="details-slot-helpers"');
    expect(out.indexOf("Connected apps here")).toBeLessThan(out.indexOf("Grants here"));
  });

  test("name and folder checks", () => {
    expect(checkName("  ")).toBe(t("panels.details.nameEmpty"));
    expect(checkName("x".repeat(41))).toContain("40");
    expect(checkName("Scout")).toBeNull();
    expect(checkFolder("")).toBe(t("panels.details.folderEmpty"));
    expect(checkFolder("projects/site")).toBe(t("panels.details.folderAbsolute"));
    expect(checkFolder("/Users/sam/site")).toBeNull();
    expect(checkFolder("~/site")).toBeNull();
  });

  test("a bot can move only to another provider that is ready", () => {
    expect(switchTargets(bot, [claude, codex, signedOut]).map((c) => c.id)).toEqual(["codex"]);
  });

  test("usage from the last run: loading, none, not reported, and numbers", () => {
    expect(html(<UsageView run={null} loading />)).toContain("kv-skeleton");
    expect(html(<UsageView run={null} loading={false} />)).toContain(t("panels.details.usageNone"));
    expect(html(<UsageView run={{ ...examples.run, usage: null }} loading={false} />)).toContain(
      t("panels.details.usageNotReported"),
    );
    const out = html(
      <UsageView
        run={{
          ...examples.run,
          usage: { inputTokens: 12_400, outputTokens: 900, costUsd: 0.0123 },
        }}
        loading={false}
      />,
    );
    expect(out).toContain("12k tokens");
    expect(out).toContain("900 tokens");
    expect(out).toContain("$0.0123");
  });
});

describe("saved permissions", () => {
  const rule = (over: Partial<PermissionRule>): PermissionRule => ({ ...examples.rule, ...over });

  test("each rule says what it covers in the approval card's own words", () => {
    expect(ruleCoverage(rule({ toolKind: "shell", prefix: "git status" }))).toBe(
      t("chat.approval.covers.command", { detail: "git status" }),
    );
    expect(ruleCoverage(rule({ toolKind: "shell", prefix: "sudo rm -rf build" }))).toBe(
      t("chat.approval.covers.exactCommand", { detail: "sudo rm -rf build" }),
    );
    expect(ruleCoverage(rule({ toolKind: "file_edit", prefix: "/Users/sam/site" }))).toBe(
      t("chat.approval.covers.path", { detail: "/Users/sam/site" }),
    );
    expect(ruleCoverage(rule({ toolKind: "file_edit", prefix: "notes.md" }))).toBe(
      t("chat.approval.covers.exactPath", { detail: "notes.md" }),
    );
    expect(ruleCoverage(rule({ toolKind: "web_fetch", prefix: "https://docs" }))).toBe(
      t("chat.approval.covers.prefix", { detail: "https://docs" }),
    );
    expect(ruleCoverage(rule({ toolKind: "web_fetch", prefix: null }))).toBe(
      t("panels.details.ruleAll"),
    );
  });

  test("loading, error with Retry, empty, and a list with Remove", () => {
    expect(
      html(
        <RulesList botName="Kivo" load={{ state: "loading" }} disabled={false} onRemove={noop} />,
      ),
    ).toContain('data-testid="rules-loading"');
    const error = html(
      <RulesList
        botName="Kivo"
        load={{ state: "error", reason: "internal", retry: () => {} }}
        disabled={false}
        onRemove={noop}
      />,
    );
    expect(error).toContain('role="alert"');
    expect(error).toContain("Try again");
    expect(
      html(
        <RulesList
          botName="Kivo"
          load={{ state: "ready", data: [], reload: () => {} }}
          disabled={false}
          onRemove={noop}
        />,
      ),
    ).toContain(t("panels.details.rulesEmpty"));
    const list = html(
      <RulesList
        botName="Kivo"
        load={{
          state: "ready",
          data: [rule({ id: "r1", effect: "allow", toolKind: "shell", prefix: "bun test" })],
          reload: () => {},
        }}
        disabled={false}
        onRemove={noop}
      />,
    );
    expect(list).toContain("Always allowed · Command");
    expect(list).toContain("bun test");
    expect(list).toContain('aria-label="Remove this permission"');
  });
});

describe("permission modes and Full auto (4.6)", () => {
  test("Full auto is not offered while Settings does not allow it", () => {
    expect(modeAvailability("full_auto", false)).toEqual({
      enabled: false,
      reason: t("panels.modes.fullAutoOff"),
    });
    expect(modeAvailability("full_auto", true).enabled).toBe(true);
    expect(modeAvailability("auto_edit", false).enabled).toBe(true);
    const off = html(
      <PermissionModePicker botName="Kivo" value="ask" fullAutoAllowed={false} onChange={noop} />,
    );
    expect(off).toMatch(/value="full_auto"[^>]*disabled|disabled=""[^>]*value="full_auto"/);
    expect(off).toContain(t("panels.modes.fullAutoOff"));
    const on = html(
      <PermissionModePicker botName="Kivo" value="ask" fullAutoAllowed onChange={noop} />,
    );
    expect(on).not.toMatch(/value="full_auto"[^>]*disabled/);
  });

  test("one line per mode explains it", () => {
    const out = html(
      <PermissionModePicker botName="Kivo" value="ask" fullAutoAllowed onChange={noop} />,
    );
    expect(out).toContain('role="radiogroup"');
    for (const mode of ["read_only", "ask", "auto_edit", "full_auto"] as const) {
      expect(out).toContain(t(`panels.modes.${mode}Help`));
    }
  });

  test("the typed confirmation must be the bot's name", () => {
    expect(fullAutoConfirmed("", "Kivo")).toBe(false);
    expect(fullAutoConfirmed("kivo", "Kivo")).toBe(false);
    expect(fullAutoConfirmed("Kiv", "Kivo")).toBe(false);
    expect(fullAutoConfirmed(" Kivo ", "Kivo")).toBe(true);
  });

  test("the warning names the risk, asks for the name, and starts disabled", () => {
    const out = html(
      <FullAutoWarning open botName="Kivo" onConfirm={() => {}} onCancel={() => {}} />,
    );
    // The dialog renders in a portal, so a static render has nothing. The pieces it uses:
    expect(out).toBe("");
    expect(t("panels.fullAuto.typeName", { name: "Kivo" })).toBe("Type Kivo to confirm");
    expect(t("panels.fullAuto.riskFiles")).toContain("any file");
  });

  test("a bot already in Full auto says so in the danger colour", () => {
    const out = html(
      <PermissionModePicker botName="Kivo" value="full_auto" fullAutoAllowed onChange={noop} />,
    );
    expect(out).toContain('data-testid="full-auto-on"');
    expect(out).toContain("text-danger");
  });
});

describe("Activity tab (5.2 Activity row)", () => {
  const exchanges = { state: "ready" as const, data: [], reload: () => {} };
  const view = (run: RunLoad, online = true) =>
    html(
      <ActivityView
        botId="kivo"
        botName="Kivo"
        online={online}
        run={run}
        exchanges={exchanges}
        names={{ kivo: "Kivo", res: "Researcher" }}
        showInChat={null}
        now={NOW}
      />,
    );

  test("loading, empty, error, and read only", () => {
    expect(view({ state: "loading" })).toContain('data-testid="activity-loading"');
    expect(view({ state: "empty" })).toContain(t("panels.activity.empty", { name: "Kivo" }));
    const error = view({ state: "error", reason: "That run was not found." });
    expect(error).toContain('role="alert"');
    expect(error).toContain("That run was not found.");
    expect(view({ state: "empty" }, false)).toContain('data-testid="panel-read-only"');
  });

  test("success: a timeline with kind, title, duration, and state for each step", () => {
    const base = { botId: "kivo", runId: "run1", sessionId: null, fromHelper: false };
    const items: Item[] = [
      {
        ...base,
        id: "i1",
        kind: "user_message",
        text: "Fix the build",
        queued: false,
        createdAt: "2026-11-23T14:00:00.000Z",
        updatedAt: "2026-11-23T14:00:00.000Z",
      },
      {
        ...base,
        id: "i2",
        kind: "tool_call",
        toolKind: "shell",
        title: "Run bun test",
        input: {},
        status: "failed",
        output: null,
        diff: null,
        createdAt: "2026-11-23T14:00:01.000Z",
        updatedAt: "2026-11-23T14:00:04.500Z",
      },
      {
        ...base,
        id: "i3",
        kind: "tool_call",
        toolKind: "file_edit",
        title: "Edit src/app.ts",
        input: {},
        status: "running",
        output: null,
        diff: null,
        createdAt: "2026-11-23T14:00:05.000Z",
        updatedAt: "2026-11-23T14:00:05.000Z",
      },
    ];
    const steps = runSteps(items, { approvals: {}, questions: {} });
    expect(steps.map((s) => [s.kind, s.title, s.state, s.durationMs])).toEqual([
      ["Request", "Fix the build", "done", null],
      ["Command", "Run bun test", "failed", 3500],
      ["Edit file", "Edit src/app.ts", "running", null],
    ]);
    const out = view({
      state: "ready",
      run: {
        ...examples.run,
        status: "running",
        trigger: "user",
        startedAt: "2026-11-23T14:00:00.000Z",
        endedAt: null,
      },
      steps,
    });
    expect(out).toContain("Current run");
    expect(out).toContain("Running");
    expect(out).toContain('aria-label="Steps"');
    expect(out).toContain("Run bun test");
    expect(out).toContain("Failed");
    expect(out).toContain("4 s");
    expect(out.match(/data-testid="activity-step"/g)?.length).toBe(3);
  });

  test("recent exchanges from team.log, both ways", () => {
    const out = html(
      <ActivityView
        botId="kivo"
        botName="Kivo"
        online
        run={{ state: "empty" }}
        exchanges={{
          state: "ready",
          data: [
            {
              ...examples.teamExchange,
              id: "e1",
              fromBotId: "kivo",
              toBotId: "res",
              text: "Find the docs",
              reply: "Here they are",
              status: "answered",
            },
            {
              ...examples.teamExchange,
              id: "e2",
              fromBotId: "res",
              toBotId: "kivo",
              text: "Which folder?",
              reply: null,
              status: "waiting",
            },
          ],
          reload: () => {},
        }}
        names={{ kivo: "Kivo", res: "Researcher" }}
        showInChat={null}
      />,
    );
    expect(out).toContain("Kivo asked Researcher");
    expect(out).toContain("Researcher asked Kivo");
    expect(out).toContain("Here they are");
    expect(out).toContain("Waiting for a reply");
    expect(
      html(
        <ActivityView
          botId="kivo"
          botName="Kivo"
          online
          run={{ state: "empty" }}
          exchanges={{ state: "loading" }}
          names={{}}
          showInChat={null}
        />,
      ),
    ).toContain('data-testid="exchanges-loading"');
  });

  test("durations read as people say them", () => {
    expect(durationWords(850)).toBe("850 ms");
    expect(durationWords(12_000)).toBe("12 s");
    expect(durationWords(184_000)).toBe("3 min 4 s");
    expect(durationWords(3_900_000)).toBe("1 h 5 min");
  });
});

describe("Routines tab (5.2 Routines row)", () => {
  const routine: Routine = {
    ...examples.routine,
    id: "r1",
    botId: "kivo",
    name: "Morning summary",
    schedule: { kind: "cron", expr: "0 9 * * 1-5", tz: "UTC" },
    scheduleText: "Every weekday at 9:00 AM",
    enabled: true,
    nextRunAt: "2026-11-24T09:00:00.000Z",
  };
  const view = (over: Partial<Parameters<typeof RoutinesView>[0]>) =>
    html(
      <RoutinesView
        botName="Kivo"
        routines={[]}
        loading={false}
        error={null}
        online
        notice={null}
        onNew={() => {}}
        onEdit={() => {}}
        onNotice={() => {}}
        now={NOW}
        {...over}
      />,
    );

  test("loading, empty with the hint, error, and read only", () => {
    expect(view({ loading: true })).toContain('data-testid="routines-loading"');
    expect(view({})).toContain("No routines. Ask Kivo to do something on a schedule.");
    expect(view({})).toContain("New routine");
    const error = view({ error: "not_implemented" });
    expect(error).toContain('role="alert"');
    expect(error).toContain(t("panels.notBuilt"));
    expect(view({ online: false })).toContain('data-testid="panel-read-only"');
    expect(view({})).toContain(t("panels.routines.awakeNote"));
  });

  test("success: name, schedule in words or Paused, a switch, and the next run", () => {
    const out = view({
      routines: [routine, { ...routine, id: "r2", name: "Weekly", enabled: false }],
    });
    expect(out).toContain("Morning summary");
    expect(out).toContain("Every weekday at 9:00 AM");
    expect(out).toContain("Paused");
    expect(out).toContain('role="switch"');
    expect(out).toContain('aria-label="Run Morning summary on schedule"');
    expect(routineLine(routine, NOW).next).toMatch(/^Next tomorrow at /);
    expect(routineLine({ ...routine, enabled: false }, NOW)).toEqual({
      schedule: "Paused",
      next: "",
    });
  });

  test("the last ten runs: loading, empty, and a list", () => {
    expect(html(<HistoryList load={{ state: "loading" }} />)).toContain('role="status"');
    expect(html(<HistoryList load={{ state: "ready", data: [], reload: () => {} }} />)).toContain(
      t("panels.routines.historyEmpty"),
    );
    const out = html(
      <HistoryList
        load={{
          state: "ready",
          data: [{ ...examples.routineRun, status: "skipped", note: "The Mac was asleep." }],
          reload: () => {},
        }}
      />,
    );
    expect(out).toContain("Skipped");
    expect(out).toContain("The Mac was asleep.");
  });

  test("the editor checks the draft and previews the next three runs", () => {
    const draft = { ...draftFrom(null, "UTC", NOW), name: "Check", instruction: "Run the tests." };
    const check = checkDraft(draft, "UTC", NOW);
    expect(check.ok).toBe(true);
    expect(check.schedule).toEqual({ kind: "cron", expr: "0 9 * * 1-5", tz: "UTC" });
    expect(check.words).toBe("At 09:00 AM, Monday through Friday");
    expect(check.preview).toEqual([
      "2026-11-24T09:00:00.000Z",
      "2026-11-25T09:00:00.000Z",
      "2026-11-26T09:00:00.000Z",
    ]);
    const empty = checkDraft({ ...draft, name: " ", instruction: "" }, "UTC", NOW);
    expect(empty.ok).toBe(false);
    expect(empty.errors.name).toBe(t("panels.editor.nameEmpty"));
    expect(empty.errors.instruction).toBe(t("panels.editor.instructionEmpty"));
    const badCron = checkDraft({ ...draft, kind: "custom", expr: "every day" }, "UTC", NOW);
    expect(badCron.errors.schedule).toBe(
      "That cron expression is not valid. invalid configuration format ('every day'), exactly five, six, or seven space separated parts are required.",
    );
    const past = checkDraft(
      { ...draft, kind: "once", date: "2026-11-01", time: "09:00" },
      "UTC",
      NOW,
    );
    expect(past.errors.schedule).toBe(t("panels.editor.dateInPast"));
  });

  test("editing a saved routine starts from its values", () => {
    const draft = draftFrom(
      { ...routine, schedule: { kind: "cron", expr: "30 17 * * 5", tz: "UTC" } },
      "UTC",
      NOW,
    );
    expect(draft.kind).toBe("weekly");
    expect(draft.day).toBe(5);
    expect(draft.time).toBe("17:30");
    expect(draft.name).toBe("Morning summary");
  });
});

describe("Memory tab (5.2 Memory row)", () => {
  const file = {
    content: "## Job\n\nKeep the team moving.\n",
    path: "~/KivoBot/bots/kivo/MEMORY.md",
    updatedAt: "2026-11-23T14:30:00.000Z",
  };
  const view = (over: Partial<Parameters<typeof MemoryFileView>[0]>) =>
    html(
      <MemoryFileView
        scope="bot"
        botName="Kivo"
        load={{ state: "ready", file }}
        online
        draft={null}
        onDraft={() => {}}
        onSave={noop}
        onRetry={() => {}}
        now={NOW}
        {...over}
      />,
    );

  test("loading, error with Retry, and the template headings when empty", () => {
    expect(view({ load: { state: "loading" } })).toContain('data-testid="memory-bot-loading"');
    const error = view({ load: { state: "error", reason: "Not built." } });
    expect(error).toContain('role="alert"');
    expect(error).toContain("Try again");
    const empty = view({
      load: { state: "ready", file: { ...file, content: "", updatedAt: null } },
    });
    expect(empty).toContain(t("panels.memory.empty"));
    for (const heading of ["Job", "Rules", "Preferences", "Work log"])
      expect(empty).toContain(heading);
    expect(empty).toContain(t("panels.memory.neverSaved"));
  });

  test("success: rendered Markdown, the path, when it was saved, and Edit", () => {
    const out = view({});
    expect(out).toContain(">Job</h3>");
    expect(out).toContain("Keep the team moving.");
    expect(out).toContain("~/KivoBot/bots/kivo/MEMORY.md");
    expect(out).toContain("Saved at ");
    expect(out).toContain('data-testid="memory-bot-edit"');
    expect(view({ scope: "user" })).toContain("Shared facts");
    expect(view({ online: false })).toMatch(/data-testid="memory-bot-edit"/);
  });

  test("editing: plain text with Save, and the notice when the file changed elsewhere", () => {
    const editing = view({
      draft: { value: "## Job\n\nMy edit.\n", base: "## Job\n" },
      load: { state: "ready", file },
    });
    expect(editing).toContain('data-testid="memory-bot-text"');
    expect(editing).toContain("Save");
    // The edit started from a different text than the file now holds.
    expect(editing).toContain('data-testid="memory-bot-conflict"');
    expect(editing).toContain(t("panels.memory.changedElsewhere"));
  });

  test("changed elsewhere: only a change that is not the user's own save", () => {
    const base = { editing: true, base: "a", current: "a", saving: null };
    expect(changedElsewhere(base)).toBe(false);
    expect(changedElsewhere({ ...base, current: "b" })).toBe(true);
    expect(changedElsewhere({ ...base, current: "b", saving: "b" })).toBe(false);
    expect(changedElsewhere({ ...base, editing: false, current: "b" })).toBe(false);
  });
});

describe("fixtures behind the dev flag (until T11 and T12 merge)", () => {
  test("with the flag off, not_implemented reaches the view", async () => {
    fakeSocket({});
    setFixtureMode(false);
    await expect(panelCall("routines.list", { botId: "kivo" })).rejects.toThrow("Not built.");
  });

  test("a routine can be created, paused, edited, run, and deleted", async () => {
    const calls = fakeSocket({});
    setFixtureMode(true);
    const seeded = await panelCall("routines.list", { botId: "kivo" });
    expect(seeded.routines.length).toBe(2);
    const created = await panelCall("routines.create", {
      botId: "kivo",
      name: "Check the build",
      instruction: "Run the tests.",
      schedule: { kind: "cron", expr: "0 9 * * *", tz: "UTC" },
    });
    expect(useAppStore.getState().routines[created.id]?.name).toBe("Check the build");
    expect(created.enabled).toBe(true);
    expect(created.nextRunAt).not.toBeNull();
    const paused = await panelCall("routines.update", { id: created.id, enabled: false });
    expect(paused.enabled).toBe(false);
    expect(paused.nextRunAt).toBeNull();
    const edited = await panelCall("routines.update", { id: created.id, name: "Nightly build" });
    expect(useAppStore.getState().routines[created.id]?.name).toBe("Nightly build");
    expect(edited.enabled).toBe(false);
    await panelCall("routines.runNow", { id: created.id });
    const history = await panelCall("routines.history", { routineId: created.id });
    expect(history.runs.length).toBe(1);
    await panelCall("routines.delete", { id: created.id });
    expect(useAppStore.getState().routines[created.id]).toBeUndefined();
    // Every call went to the daemon first.
    expect(calls).toContain("routines.create");
    expect(calls).toContain("routines.delete");
  });

  test("a memory edit is saved and read back, and reloads the view's file", async () => {
    fakeSocket({});
    setFixtureMode(true);
    const before = useAppStore.getState().memoryVersion["bot:kivo"] ?? 0;
    await panelCall("memory.set", { scope: "bot", botId: "kivo", content: "## Job\n\nNew.\n" });
    const read = await panelCall("memory.get", { scope: "bot", botId: "kivo" });
    expect(read.content).toBe("## Job\n\nNew.\n");
    expect(useAppStore.getState().memoryVersion["bot:kivo"]).toBe(before + 1);
    const user = await panelCall("memory.get", { scope: "user" });
    expect(user.path).toContain("USER.md");
  });

  test("the team log lists exchanges with the other bots", async () => {
    fakeSocket({});
    setFixtureMode(true);
    const log = await panelCall("team.log", { botId: "kivo" });
    expect(log.exchanges.length).toBe(2);
    expect(log.exchanges[0]?.toBotId).toBe("res");
  });

  test("once the daemon answers, the fixtures are not used", async () => {
    fakeSocket({ "routines.list": () => ({ routines: [] }) });
    setFixtureMode(true);
    expect((await panelCall("routines.list", { botId: "kivo" })).routines).toEqual([]);
  });
});
