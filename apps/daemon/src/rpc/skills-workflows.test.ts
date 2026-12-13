import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { existsSync, mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { type Bot, type Item, SKILL_LIMITS } from "@kivobot/contracts";
import { STARTER_SKILLS } from "@kivobot/core/skills";
import { configFromEnv } from "../config";
import { type Daemon, startDaemon } from "../server";
import { RpcError_, signIn, TestClient } from "../testing/ws-client";

// skills.* and workflows.* over the socket (M2, T43): the starter skills on a new data folder,
// the Skills pane's calls, a bot's allowed list, and a workflow run on the mock engine with a
// review card answered over RPC.

const silent = { info() {}, warn() {}, error() {} };

let dir: string;
let daemon: Daemon;
let ws: TestClient;
let kivo: Bot;
let scout: Bot;

async function until(check: () => boolean, label: string, ms = 10_000): Promise<void> {
  const end = Date.now() + ms;
  while (!check()) {
    if (Date.now() > end) throw new Error(`timed out waiting for ${label}`);
    await Bun.sleep(10);
  }
}

async function failure(call: Promise<unknown>): Promise<{ code: string; message: string }> {
  try {
    await call;
  } catch (error) {
    if (error instanceof RpcError_) return error.error;
    throw error;
  }
  throw new Error("the call did not fail");
}

const b64 = (text: string) => Buffer.from(text).toString("base64");

beforeAll(async () => {
  dir = mkdtempSync(join(tmpdir(), "kivobotd-skills-"));
  daemon = await startDaemon(
    configFromEnv({
      KIVOBOT_DEV: "1",
      KIVOBOT_PORT: "0",
      KIVOBOT_DATA_DIR: dir,
      KIVOBOT_WORKSPACE_DIR: join(dir, "workspaces"),
      KIVOBOT_WEB_DIR: join(dir, "no-web"),
      KIVOBOT_MOCK_DELAY_SCALE: "0",
    }),
    { log: silent },
  );
  ws = await TestClient.connect(daemon.origin, await signIn(daemon.launchUrl()));
  const snap = await ws.request("app.snapshot", {});
  await ws.request("app.subscribe", { sinceSeq: snap.lastSeq });
  const avatar = { shape: "crane", color: "teal" } as const;
  kivo = await ws.request("bots.create", {
    name: "Kivo",
    avatar,
    connectionId: "mock-a",
    isPrimary: true,
  });
  scout = await ws.request("bots.create", { name: "Scout", avatar, connectionId: "mock-b" });
});

afterAll(async () => {
  ws?.close();
  await daemon?.stop();
  rmSync(dir, { recursive: true, force: true });
});

describe("skills.*", () => {
  test("a new data folder has the ten starter skills, on disk", async () => {
    const { skills } = await ws.request("skills.list", {});
    expect(skills).toHaveLength(STARTER_SKILLS.length);
    expect(skills.every((s) => s.source === "starter")).toBe(true);
    expect(existsSync(join(dir, "skills", "small-steps", "SKILL.md"))).toBe(true);
    const { instructions } = await ws.request("skills.get", { id: "small-steps" });
    expect(instructions).toContain("Split the work into steps");
  });

  test("save, import, and delete; each tells the pages", async () => {
    const saved = await ws.request("skills.save", {
      name: "Meeting notes",
      description: "Turn notes into a list of actions.",
      instructions: "List each action with an owner.",
    });
    expect(saved).toMatchObject({ id: "meeting-notes", source: "user" });
    expect(readFileSync(join(dir, "skills", "meeting-notes", "SKILL.md"), "utf8")).toContain(
      "name: Meeting notes",
    );
    const imported = await ws.request("skills.import", {
      files: [
        { path: "brief/SKILL.md", base64: b64("# Brief\nWrite a brief.\n\nUse the template.") },
        { path: "brief/template.md", base64: b64("Goal:") },
      ],
    });
    expect(imported).toMatchObject({ id: "brief", files: ["template.md"] });
    const big = b64(`# Big\nToo big.\n${"x".repeat(SKILL_LIMITS.fileBytes)}`);
    const refused = await failure(
      ws.request("skills.import", { files: [{ path: "big.md", base64: big }] }),
    );
    expect(refused.code).toBe("invalid");
    expect(refused.message).toContain("larger than 50 KB");

    await ws.request("skills.delete", { id: "meeting-notes" });
    expect(existsSync(join(dir, "skills", "meeting-notes"))).toBe(false);
    expect(ws.live.filter((e) => e.type === "skills.changed").length).toBeGreaterThanOrEqual(3);
  });

  test("a bot keeps only skills in the library; deleting a skill turns it off", async () => {
    // A stale id is dropped rather than refused, so it never blocks the other switches.
    const on = await ws.request("bots.update", {
      id: kivo.id,
      skills: ["nope", "brief", "small-steps", "brief"],
    });
    expect(on.skills).toEqual(["brief", "small-steps"]);
    await ws.request("skills.delete", { id: "brief" });
    expect(daemon.store.bots.get(kivo.id)?.skills).toEqual(["small-steps"]);
  });

  test("a bot from a template gets its starter skill", async () => {
    const bot = await ws.request("bots.createFromTemplate", {
      templateId: "writer",
      connectionId: "mock-a",
    });
    expect(bot.skills).toEqual(["plain-edit"]);
  });
});

describe("workflows.*", () => {
  test("save, run on the mock engine, review over RPC, and list the runs", async () => {
    const workflow = await ws.request("workflows.save", {
      name: "Hello chain",
      steps: [
        { kind: "bot", botId: kivo.id, instruction: "/mock hello first" },
        { kind: "bot", botId: scout.id, instruction: "/mock hello second" },
        { kind: "review", instruction: "Read it." },
      ],
    });
    const { workflows } = await ws.request("workflows.list", {});
    expect(workflows.map((w) => w.id)).toContain(workflow.id);

    const run = await ws.request("workflows.run", { id: workflow.id });
    expect(run.status).toBe("running");
    const busy = await failure(ws.request("workflows.run", { id: workflow.id }));
    expect(busy.code).toBe("conflict");

    const card = (): Extract<Item, { kind: "workflow_review" }> | undefined =>
      ws.events
        .map((f) => f.e)
        .flatMap((e) =>
          e.type === "item.added" && e.item.kind === "workflow_review" ? [e.item] : [],
        )
        .at(-1);
    await until(() => card() !== undefined, "the review card");
    expect(card()?.botId).toBe(scout.id);
    expect(card()?.output).toContain('You wrote: "second"');

    const refused = await failure(
      ws.request("workflows.review", { itemId: card()?.id ?? "", response: "send_back" }),
    );
    expect(refused.code).toBe("invalid");
    const approved = await ws.request("workflows.review", {
      itemId: card()?.id ?? "",
      response: "approve",
    });
    expect(approved).toMatchObject({ kind: "workflow_review", status: "approved" });

    const { runs } = await ws.request("workflows.runs", { workflowId: workflow.id });
    expect(runs[0]).toMatchObject({ id: run.id, status: "completed" });
    expect(ws.live.some((e) => e.type === "workflow.run" && e.run.status === "completed")).toBe(
      true,
    );
  });

  test("setSchedule makes a routine on the first bot, and null removes it", async () => {
    const workflow = await ws.request("workflows.save", {
      name: "Daily",
      steps: [{ kind: "bot", botId: scout.id, instruction: "Say hi." }],
    });
    const scheduled = await ws.request("workflows.setSchedule", {
      id: workflow.id,
      schedule: { kind: "cron", expr: "0 9 * * *", tz: "UTC" },
      enabled: false,
    });
    const { routines } = await ws.request("routines.list", { botId: scout.id });
    expect(routines.find((r) => r.id === scheduled.routineId)).toMatchObject({
      name: "Workflow: Daily",
      enabled: false,
    });
    const off = await ws.request("workflows.setSchedule", { id: workflow.id, schedule: null });
    expect(off.routineId).toBeNull();
    await ws.request("workflows.delete", { id: workflow.id });
    expect(
      (await ws.request("workflows.list", {})).workflows.some((w) => w.id === workflow.id),
    ).toBe(false);
  });
});
