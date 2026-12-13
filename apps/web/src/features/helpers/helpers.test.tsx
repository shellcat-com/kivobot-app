import { afterAll, afterEach, beforeEach, describe, expect, test } from "bun:test";
import type {
  Bot,
  Connection,
  HelperItem,
  Item,
  ModelInfo,
  RpcMethod,
  Run,
} from "@kivobot/contracts";
import { examples } from "@kivobot/contracts/examples";
import { renderToStaticMarkup } from "react-dom/server";
import { setSocket } from "../../client/rpc";
import type { KivoSocket } from "../../client/socket";
import { useAppStore } from "../../hooks";
import { emptyState } from "../../state/types";
import { BotHelpersSettings } from "./BotHelpersSettings";
import { HelperBlock } from "./HelperBlock";
import { HelperTranscript } from "./HelperTranscript";
import { HelperUnavailableNote } from "./HelperUnavailableNote";
import { SecondOpinionList } from "./SecondOpinionMenu";
import {
  forgetRunsOnSnapshot,
  holdRun,
  loadRun,
  RUN_CACHE_MAX,
  resetHelpersStore,
  useHelpersStore,
} from "./store";
import { VerdictBlock } from "./VerdictBlock";
import {
  canCheck,
  connectionFor,
  elapsedMs,
  elapsedText,
  endReason,
  findingsMessage,
  jobChain,
  jobModels,
  modelView,
  opinionProviders,
  quoteOf,
  stateTone,
  usageText,
} from "./words";

const html = (node: React.ReactNode) => renderToStaticMarkup(node);

const bot: Bot = { ...examples.bot, name: "Kivo", connectionId: "mock-a", model: null };
const ctx = { botId: bot.id, bot };

function conn(id: string, label: string, patch: Partial<Connection> = {}): Connection {
  return { ...examples.connection, id, label, displayName: null, enabled: true, ...patch };
}
const mockA = conn("mock-a", "Mock A", { state: "connected", billing: "local" });
const mockB = conn("mock-b", "Mock B", { state: "connected", billing: "api_key" });
const mockC = conn("mock-c", "Mock C", { state: "not_installed" });

function model(id: string, label: string, patch: Partial<ModelInfo> = {}): ModelInfo {
  return {
    id,
    label,
    efforts: [],
    defaultEffort: null,
    isDefault: false,
    tags: ["local"],
    note: null,
    favorite: false,
    hidden: false,
    ...patch,
  };
}

const helperRunId = "01KRVN0000000000000000HELP";

function helperItem(patch: Partial<HelperItem> = {}): HelperItem {
  return {
    ...examples.items.helper,
    id: "01K1TEM00000000000000HELPR",
    helperRunId,
    providerLabel: "Mock B",
    model: "mock-b-quick",
    role: "do",
    title: "Update notes.md",
    status: "running",
    createdAt: "2026-11-23T09:00:00.000Z",
    updatedAt: "2026-11-23T09:00:00.000Z",
    ...patch,
  } as HelperItem;
}

function helperRun(patch: Partial<Run> = {}): Run {
  return {
    ...examples.helperRun,
    id: helperRunId,
    helper: { ...examples.runHelper, connectionId: "mock-b", model: "mock-b-quick", role: "do" },
    ...patch,
  };
}

function fakeSocket(answers: Partial<Record<RpcMethod, (p: unknown) => unknown>>): string[] {
  const calls: string[] = [];
  setSocket({
    request: (method: RpcMethod, params: unknown) => {
      calls.push(method);
      const answer = answers[method];
      if (!answer) return Promise.reject(new Error("no answer"));
      // A real socket rejects; it never throws.
      return Promise.resolve().then(() => answer(params));
    },
  } as unknown as KivoSocket);
  return calls;
}

// A static render reads a store's initial state, so seeding writes both.
const appInitial = { ...useAppStore.getInitialState() };
const helpersInitial = { ...useHelpersStore.getInitialState() };
function seedApp(patch: Partial<ReturnType<typeof useAppStore.getState>>): void {
  useAppStore.setState(patch);
  Object.assign(useAppStore.getInitialState(), patch);
}
function seedHelpers(patch: Partial<ReturnType<typeof useHelpersStore.getState>>): void {
  useHelpersStore.setState(patch);
  Object.assign(useHelpersStore.getInitialState(), patch);
}

afterAll(() => {
  Object.assign(useAppStore.getInitialState(), appInitial);
  useAppStore.setState(appInitial);
  Object.assign(useHelpersStore.getInitialState(), helpersInitial);
  useHelpersStore.setState(helpersInitial);
});

beforeEach(() => {
  resetHelpersStore();
  seedHelpers({ runs: {}, open: {}, sent: {} });
  seedApp({
    ...emptyState(),
    connection: "open",
    ready: true,
    bots: { [bot.id]: bot },
    connections: { "mock-a": mockA, "mock-b": mockB, "mock-c": mockC },
  });
});
afterEach(() => setSocket(null));

describe("words", () => {
  test("state tone never stands alone: every status has words", () => {
    expect(stateTone("completed")).toBe("success");
    expect(stateTone("waiting_approval")).toBe("warning");
    expect(stateTone("failed")).toBe("danger");
    expect(stateTone("running")).toBe("neutral");
  });

  test("time so far", () => {
    expect(elapsedText(12_400)).toBe("12 s");
    expect(elapsedText(184_000)).toBe("3 min 4 s");
    expect(elapsedText(3_900_000)).toBe("1 h 5 min");
    const item = helperItem({ status: "completed", updatedAt: "2026-11-23T09:00:30.000Z" });
    expect(elapsedMs(item, null, 0)).toBe(30_000);
    const run = helperRun({ startedAt: "2026-11-23T09:00:10.000Z", endedAt: null });
    expect(elapsedMs(helperItem(), run, Date.parse("2026-11-23T09:00:15.000Z"))).toBe(5000);
  });

  test("usage in words", () => {
    expect(usageText(null)).toBeNull();
    expect(usageText({})).toBeNull();
    expect(usageText({ inputTokens: 1200, outputTokens: 340 })).toBe("1.2k in, 340 out");
    expect(usageText({ costUsd: 0.0123 })).toBe("$0.0123 spent");
    expect(usageText({ outputTokens: 5, costUsd: 2.5 })).toBe("5 out, $2.50 spent");
  });

  test("why a helper ended", () => {
    expect(endReason("completed", null)).toBeNull();
    expect(endReason("failed", { error: { code: "x", message: "Mock B crashed." } })).toBe(
      "Mock B crashed.",
    );
    expect(endReason("failed", null)).toBe("The helper failed.");
    expect(endReason("cancelled", null)).toBe("The helper was stopped before it finished.");
  });

  test("the connection comes from the run, else from the provider's name", () => {
    const all = [mockA, mockB, mockC];
    expect(connectionFor(helperItem(), helperRun(), all)?.id).toBe("mock-b");
    expect(connectionFor(helperItem({ providerLabel: "Mock C" }), null, all)?.id).toBe("mock-c");
    expect(connectionFor(helperItem({ providerLabel: "Gone" }), null, all)).toBeNull();
  });

  test("the model's label and tags", () => {
    const models = [model("a", "Alpha", { isDefault: true, tags: ["free"] }), model("b", "Beta")];
    expect(modelView("b", models)).toEqual({ label: "Beta", tags: ["local"] });
    expect(modelView(null, models)).toEqual({ label: "Provider default", tags: [] });
    expect(modelView("zzz", models)).toEqual({ label: "zzz", tags: [] });
    expect(modelView("default", models)).toEqual({ label: "Provider default", tags: [] });
  });

  test("only the bot's own finished answers can be checked", () => {
    const answer = { ...examples.items.bot_message } as Item;
    expect(canCheck(answer)).toBe(true);
    expect(canCheck({ ...answer, streaming: true } as Item)).toBe(false);
    expect(canCheck({ ...answer, fromHelper: true } as Item)).toBe(false);
    expect(canCheck({ ...answer, runId: null } as Item)).toBe(false);
    expect(canCheck(examples.items.user_message as Item)).toBe(false);
  });

  test("the findings message has the fixed first line and fits the limit", () => {
    const text = findingsMessage("Mock B · Mock B Quick", "All good.", 100_000);
    expect(text.split("\n")[0]).toBe(
      "A second opinion from Mock B · Mock B Quick on your answer. Please read its findings:",
    );
    expect(text.endsWith("All good.")).toBe(true);
    expect(findingsMessage("M", "x".repeat(500), 200).length).toBeLessThanOrEqual(200);
  });

  test("the findings message names the answer it checked, under the first line", () => {
    const text = findingsMessage("Mock B", "All good.", 100_000, "The parser handles it.");
    const lines = text.split("\n");
    expect(lines[0]).toBe("A second opinion from Mock B on your answer. Please read its findings:");
    expect(lines[1]).toBe('The answer it checked: "The parser handles it."');
    expect(text.endsWith("All good.")).toBe(true);
    expect(findingsMessage("M", "x".repeat(500), 200, "q".repeat(120)).length).toBeLessThanOrEqual(
      200,
    );
  });

  test("a quote of the checked answer is plain text", () => {
    expect(quoteOf("**Bold** and `code` [link](https://x.y)")).toBe("Bold and code link");
    expect(quoteOf("a".repeat(200), 20)).toHaveLength(20);
  });
});

describe("second-opinion list", () => {
  const models = {
    "mock-a": {
      models: [
        model("a-quick", "Mock A Quick", { isDefault: true }),
        model("a-deep", "Mock A Deep"),
        model("a-old", "Mock A Old", { hidden: true }),
      ],
      loading: false,
      error: null,
    },
    "mock-b": {
      models: [
        model("b-quick", "Mock B Quick", { isDefault: true }),
        model("b-star", "Mock B Star", { favorite: true }),
        model("b-deep", "Mock B Deep"),
      ],
      loading: false,
      error: null,
    },
  };

  test("favourites and defaults, the bot's own model marked and first", () => {
    const groups = opinionProviders({
      connections: [mockB, mockA],
      allowed: null,
      models,
      bot: { connectionId: "mock-a", model: null },
      query: "",
    });
    expect(groups.map((g) => g.connection.id)).toEqual(["mock-a", "mock-b"]);
    expect(groups[0]?.models.map((m) => [m.model.id, m.yours])).toEqual([["a-quick", true]]);
    expect(groups[0]?.more).toBe(1);
    expect(groups[1]?.models.map((m) => m.model.id)).toEqual(["b-quick", "b-star"]);
    expect(groups[1]?.more).toBe(1);
  });

  test("search finds the rest, never hidden models", () => {
    const groups = opinionProviders({
      connections: [mockA, mockB],
      allowed: null,
      models,
      bot: { connectionId: "mock-a", model: "a-deep" },
      query: "deep",
    });
    expect(groups.flatMap((g) => g.models.map((m) => m.model.id))).toEqual(["a-deep", "b-deep"]);
    expect(groups[0]?.models[0]?.yours).toBe(true);
    const old = opinionProviders({
      connections: [mockA],
      allowed: null,
      models,
      bot: { connectionId: "mock-a", model: null },
      query: "old",
    });
    expect(old).toEqual([]);
  });

  test("only the providers the bot's helpers may use", () => {
    const groups = opinionProviders({
      connections: [mockA, mockB],
      allowed: ["mock-b"],
      models,
      bot: { connectionId: "mock-a", model: null },
      query: "",
    });
    expect(groups.map((g) => g.connection.id)).toEqual(["mock-b"]);
  });

  test("helpers off: the list says so and offers the details", () => {
    const out = html(
      <SecondOpinionList bot={{ ...bot, helpersAllowed: false }} itemId="x" onStarted={() => {}} />,
    );
    expect(out).toContain("Helpers are off for Kivo.");
    expect(out).toContain("Open details");
  });

  test("helper settings leave out every ready provider: the list points to the bot's details", () => {
    const out = html(
      <SecondOpinionList
        bot={{ ...bot, helperConnectionIds: ["mock-c"] }}
        itemId="x"
        onStarted={() => {}}
      />,
    );
    expect(out).toContain('data-testid="opinion-all-excluded"');
    expect(out).toContain("Open details");
    expect(out).not.toContain("Open providers");
  });

  test("ready providers show while their models load, with the billing label per token", () => {
    const out = html(<SecondOpinionList bot={bot} itemId="x" onStarted={() => {}} />);
    expect(out).toContain('data-testid="opinion-search"');
    expect(out).toContain("Mock A");
    expect(out).toContain("Mock B");
    expect(out).not.toContain("Mock C");
    expect(out).toContain("Loading models");
    expect(out).toContain('data-testid="billing-label"');
  });
});

describe("helper block", () => {
  test("working: provider and model, role, title, state with time, and Stop", () => {
    seedApp({ runs: { [helperRunId]: helperRun({ status: "running" }) } });
    const out = html(<HelperBlock item={helperItem()} context={ctx} />);
    expect(out).toContain('aria-label="Helper on Mock B · mock-b-quick: Update notes.md"');
    expect(out).toContain("Doing");
    expect(out).toContain("Update notes.md");
    expect(out).toContain("Working, ");
    expect(out).toContain('data-testid="helper-stop"');
    expect(out).toContain('aria-expanded="false"');
    expect(out).toContain('aria-live="polite"');
  });

  test("starting: the provider and model, no time yet", () => {
    const out = html(<HelperBlock item={helperItem({ status: "queued" })} context={ctx} />);
    expect(out).toContain("Starting");
    expect(out).not.toContain("Starting, ");
  });

  test("waiting behind a helper that changes files: the reason", () => {
    const reason = "Waiting for the helper that is changing files in this folder to finish.";
    const out = html(
      <HelperBlock item={helperItem({ status: "queued", resultPreview: reason })} context={ctx} />,
    );
    expect(out).toContain('data-testid="helper-wait"');
    expect(out).toContain(reason);
  });

  test("needs permission: the state says so, with a mark that is not colour alone", () => {
    const out = html(
      <HelperBlock item={helperItem({ status: "waiting_approval" })} context={ctx} />,
    );
    expect(out).toContain("Waiting for your approval");
    expect(out).toContain('data-tone="warning"');
  });

  test("done: the first lines of the result and the usage, and no Stop", () => {
    seedApp({
      runs: {
        [helperRunId]: helperRun({
          status: "completed",
          usage: { inputTokens: 200, outputTokens: 60 },
        }),
      },
    });
    const out = html(
      <HelperBlock
        item={helperItem({ status: "completed", resultPreview: "Done. I added a line." })}
        context={ctx}
      />,
    );
    expect(out).toContain("Done");
    expect(out).toContain("Done. I added a line.");
    expect(out).toContain("Usage: 200 in, 60 out");
    expect(out).not.toContain('data-testid="helper-stop"');
  });

  test("failed: the reason in one line, from the helper's run", () => {
    seedApp({
      runs: {
        [helperRunId]: helperRun({
          status: "failed",
          error: { code: "engine_crashed", message: "Mock B stopped working." },
        }),
      },
    });
    const out = html(<HelperBlock item={helperItem({ status: "failed" })} context={ctx} />);
    expect(out).toContain("Failed");
    expect(out).toContain('data-testid="helper-reason"');
    expect(out).toContain("Mock B stopped working.");
  });

  test("daemon unreachable: Stop is disabled, and the state is the last known one", () => {
    seedApp({ connection: "reconnecting" as never });
    const out = html(<HelperBlock item={helperItem()} context={ctx} />);
    expect(out).toMatch(
      /data-testid="helper-stop"[^>]*aria-disabled="true"|aria-disabled="true"[^>]*data-testid="helper-stop"/,
    );
    expect(out).toContain("Last known state");
  });

  test("open: it shows the helper's work, with the brief left out", () => {
    seedHelpers({
      open: { [helperItem().id]: true },
      runs: {
        [helperRunId]: {
          status: "loaded",
          error: null,
          data: {
            run: helperRun({ status: "completed" }),
            helperRuns: [],
            items: [
              { ...examples.items.user_message, id: "U1", runId: helperRunId, text: "the brief" },
              {
                ...examples.items.bot_message,
                id: "B1",
                runId: helperRunId,
                fromHelper: true,
                text: "The result.",
              },
            ] as Item[],
          },
        },
      },
    });
    const out = html(<HelperBlock item={helperItem({ status: "completed" })} context={ctx} />);
    expect(out).toContain('aria-expanded="true"');
    expect(out).toContain('data-testid="helper-transcript"');
    expect(out).toContain("The result.");
    expect(out).not.toContain("the brief");
  });

  test("the transcript says when its work could not load, with Retry", () => {
    seedHelpers({
      runs: { [helperRunId]: { status: "error", error: "not_found", data: null } },
    });
    const out = html(<HelperTranscript item={helperItem()} botId={bot.id} />);
    expect(out).toContain("Could not load the helper&#x27;s work: not_found");
    expect(out).toContain("Retry");
  });
});

describe("runs.get once", () => {
  test("loading twice asks the daemon once", async () => {
    const calls = fakeSocket({
      "runs.get": () => ({ run: helperRun(), items: [], helperRuns: [] }),
    });
    await Promise.all([loadRun(helperRunId), loadRun(helperRunId)]);
    await loadRun(helperRunId);
    expect(calls).toEqual(["runs.get"]);
    expect(useHelpersStore.getState().runs[helperRunId]?.status).toBe("loaded");
  });

  test("after an error, Retry loads again", async () => {
    let fail = true;
    const calls = fakeSocket({
      "runs.get": () => {
        if (fail) throw new Error("down");
        return { run: helperRun(), items: [], helperRuns: [] };
      },
    });
    await loadRun(helperRunId);
    expect(useHelpersStore.getState().runs[helperRunId]?.status).toBe("error");
    fail = false;
    await loadRun(helperRunId);
    expect(calls).toHaveLength(2);
    expect(useHelpersStore.getState().runs[helperRunId]?.status).toBe("loaded");
  });

  test("the cache keeps at most RUN_CACHE_MAX runs, and never one an open block shows", async () => {
    fakeSocket({ "runs.get": () => ({ run: helperRun(), items: [], helperRuns: [] }) });
    const release = holdRun("R0");
    for (let i = 0; i <= RUN_CACHE_MAX + 4; i++) await loadRun(`R${i}`);
    const kept = Object.keys(useHelpersStore.getState().runs);
    expect(kept).toHaveLength(RUN_CACHE_MAX);
    expect(kept).toContain("R0"); // shown, so kept although it is the oldest
    expect(kept).not.toContain("R1");
    expect(kept).toContain(`R${RUN_CACHE_MAX + 4}`);
    release();
  });

  test("a full snapshot forgets loaded runs", async () => {
    fakeSocket({ "runs.get": () => ({ run: helperRun(), items: [], helperRuns: [] }) });
    forgetRunsOnSnapshot();
    await loadRun(helperRunId);
    useAppStore.setState({
      chats: {
        [bot.id]: { ids: [], loaded: true, loading: false, hasMore: false, error: null },
      },
    });
    expect(useHelpersStore.getState().runs[helperRunId]?.status).toBe("loaded");
    useAppStore.setState({ chats: {} }); // what applySnapshot does
    expect(useHelpersStore.getState().runs[helperRunId]).toBeUndefined();
  });
});

describe("verdict block", () => {
  const answer = {
    ...examples.items.bot_message,
    id: "ANSWER1",
    text: "The parser handles **empty** input.",
  } as Item;
  const verdictItem = () =>
    helperItem({
      status: "completed",
      role: "review",
      aboutItemId: "ANSWER1",
      title: "Second opinion",
    });

  test("names the model and the answer it checked, shows the verdict, and one send button", () => {
    seedApp({
      items: { ANSWER1: answer },
      chats: {
        [bot.id]: { ids: ["ANSWER1"], loaded: true, loading: false, hasMore: false, error: null },
      },
    });
    seedHelpers({
      runs: {
        [helperRunId]: {
          status: "loaded",
          error: null,
          data: {
            run: helperRun({ status: "completed" }),
            helperRuns: [],
            items: [
              {
                ...examples.items.bot_message,
                id: "V1",
                runId: helperRunId,
                fromHelper: true,
                text: "One real problem: **null** input.",
              },
            ] as Item[],
          },
        },
      },
    });
    const out = html(<VerdictBlock item={verdictItem()} context={ctx} />);
    expect(out).toContain('aria-label="Second opinion from Mock B · mock-b-quick"');
    expect(out).toContain("On Kivo&#x27;s answer:");
    expect(out).toContain("The parser handles empty input.");
    expect(out).toContain("Show the answer");
    expect(out).toContain("One real problem");
    expect(out).toContain("Send findings to the bot");
  });

  test("reads Sent once the findings are in the chat", () => {
    const text = findingsMessage("Mock B · mock-b-quick", "Looks fine.", 100_000);
    seedApp({
      items: {
        ANSWER1: answer,
        SENT1: { ...examples.items.user_message, id: "SENT1", text } as Item,
      },
      chats: {
        [bot.id]: {
          ids: ["ANSWER1", "SENT1"],
          loaded: true,
          loading: false,
          hasMore: false,
          error: null,
        },
      },
    });
    seedHelpers({
      runs: {
        [helperRunId]: {
          status: "loaded",
          error: null,
          data: {
            run: helperRun({ status: "completed" }),
            helperRuns: [],
            items: [
              { ...examples.items.bot_message, id: "V1", runId: helperRunId, text: "Looks fine." },
            ] as Item[],
          },
        },
      },
    });
    const out = html(<VerdictBlock item={verdictItem()} context={ctx} />);
    expect(out).toContain("Sent");
    expect(out).not.toContain("Send findings to the bot");
  });

  test("while it checks: the state and Stop, no verdict yet", () => {
    const checking = helperItem({ role: "review", aboutItemId: "ANSWER1" });
    const out = html(<VerdictBlock item={checking} context={ctx} />);
    expect(out).toContain("is checking the answer");
    expect(out).toContain('data-testid="helper-stop"');
    expect(out).not.toContain('data-testid="verdict-send"');
  });
});

describe("helper_unavailable note", () => {
  test("the reason and Connect provider", () => {
    const note = {
      ...examples.items.note,
      note: "helper_unavailable",
      text: "Mock C is not installed on this Mac.",
      ref: "mock-c",
    } as Extract<Item, { kind: "note" }>;
    const out = html(<HelperUnavailableNote item={note} context={ctx} />);
    expect(out).toContain("Mock C is not installed on this Mac.");
    expect(out).toContain("Connect provider");
    expect(out).toContain('data-connection="mock-c"');
  });
});

describe("helpers settings", () => {
  test("on, with All providers", () => {
    const out = html(<BotHelpersSettings bot={bot} readOnly={false} />);
    expect(out).toContain('data-testid="helpers-switch"');
    expect(out).toMatch(
      /data-testid="helpers-switch"[^>]*aria-checked="true"|aria-checked="true"[^>]*data-testid="helpers-switch"/,
    );
    expect(out).toContain("All providers");
    expect(out).not.toContain('data-testid="helpers-provider-mock-a"');
    expect(out).toContain("Last job");
    expect(out).toContain("No jobs yet.");
  });

  test("a chosen list shows one switch per provider", () => {
    const out = html(
      <BotHelpersSettings bot={{ ...bot, helperConnectionIds: ["mock-b"] }} readOnly={false} />,
    );
    expect(out).toContain('data-testid="helpers-provider-mock-a"');
    expect(out).toContain('data-testid="helpers-provider-mock-b"');
    expect(out).toContain("Mock C, Not installed");
  });

  test("off: no provider list", () => {
    const out = html(
      <BotHelpersSettings bot={{ ...bot, helpersAllowed: false }} readOnly={false} />,
    );
    expect(out).toContain("Helpers are off. Kivo does every job alone.");
    expect(out).not.toContain("All providers");
  });

  test("read only while reconnecting", () => {
    const out = html(<BotHelpersSettings bot={bot} readOnly={true} />);
    expect(out).toContain("Reconnecting. Changes are possible again");
  });
});

describe("last job", () => {
  const top = (id: string, patch: Partial<Run> = {}): Run => ({
    ...examples.run,
    id,
    botId: bot.id,
    parentRunId: null,
    helper: null,
    ...patch,
  });

  test("follows reply runs back to the run that started the job", () => {
    const first = top("R1", { trigger: "user" });
    const reply = top("R2", { trigger: "reply", triggerRef: "R1" });
    expect(jobChain(reply, { R1: first }).map((r) => r.id)).toEqual(["R2", "R1"]);
    expect(jobChain(first, {}).map((r) => r.id)).toEqual(["R1"]);
  });

  test("one row per model, usage summed", () => {
    const rows = jobModels(
      [
        top("R1", { model: null, usage: { inputTokens: 100 } }),
        top("R2", { model: null, usage: { inputTokens: 50 } }),
      ],
      [
        helperRun({ id: "H1", usage: { inputTokens: 200, outputTokens: 60 } }),
        helperRun({ id: "H2", usage: { inputTokens: 10, outputTokens: 1 } }),
      ],
      "mock-a",
    );
    expect(rows).toEqual([
      {
        key: "bot:mock-a:",
        connectionId: "mock-a",
        model: null,
        own: true,
        usage: { inputTokens: 150 },
      },
      {
        key: "helper:mock-b:mock-b-quick",
        connectionId: "mock-b",
        model: "mock-b-quick",
        own: false,
        usage: { inputTokens: 210, outputTokens: 61 },
      },
    ]);
  });

  test("runs on `default` or no model join the real model's row, so one model is one row", () => {
    const helper = (id: string, model: string | null, inputTokens: number) =>
      helperRun({
        id,
        model,
        helper: {
          ...(helperRun({}).helper as NonNullable<Run["helper"]>),
          connectionId: "claude",
          model,
        },
        usage: { inputTokens },
      });
    const rows = jobModels(
      [
        top("R1", { model: null, usage: { inputTokens: 1 } }),
        top("R2", { model: "claude-opus-5-5", usage: { inputTokens: 2 } }),
      ],
      [helper("H1", "default", 10), helper("H2", "claude-opus-5-5", 20)],
      "claude",
    );
    expect(rows.map((r) => [r.key, r.model, r.usage?.inputTokens])).toEqual([
      ["bot:claude:claude-opus-5-5", "claude-opus-5-5", 3],
      ["helper:claude:claude-opus-5-5", "claude-opus-5-5", 30],
    ]);
  });

  test("`default` and no model share one row when the real model is unknown or not one", () => {
    const rows = jobModels(
      [
        top("R1", { model: null, usage: { inputTokens: 1 } }),
        top("R2", { model: "default", usage: { inputTokens: 2 } }),
      ],
      [],
      "claude",
    );
    expect(rows.map((r) => [r.key, r.model, r.usage?.inputTokens])).toEqual([
      ["bot:claude:", null, 3],
    ]);
    const two = jobModels(
      [
        top("R1", { model: null, usage: { inputTokens: 1 } }),
        top("R2", { model: "claude-opus-5-5", usage: { inputTokens: 2 } }),
        top("R3", { model: "claude-sonnet-5-5", usage: { inputTokens: 4 } }),
      ],
      [],
      "claude",
    );
    expect(two.map((r) => r.model)).toEqual([null, "claude-opus-5-5", "claude-sonnet-5-5"]);
  });
});
