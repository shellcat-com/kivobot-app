import { describe, expect, test } from "bun:test";
import { harness } from "../runs/test-harness";

// The Full auto guard on `bots.update`, new bots' switches, and the fields of `bots.update`
// (master plan 6.2 and 7.3).

describe("bots and modes", () => {
  test("setting a bot to Full auto without the fullAutoAllowed flag is refused", () => {
    const h = harness();
    expect(() => h.runtime.bots.update({ id: h.bot.id, permissionMode: "full_auto" })).toThrow(
      "Full auto is switched off",
    );
    expect(h.store.bots.get(h.bot.id)?.permissionMode).toBe("ask");
    expect(h.store.auditLog.list(5).some((e) => e.action === "bot.mode_changed")).toBe(false);
  });

  test("with the flag on, Full auto is saved with an audit entry", () => {
    const h = harness({ flags: { fullAutoAllowed: () => true } });
    const bot = h.runtime.bots.update({ id: h.bot.id, permissionMode: "full_auto" });
    expect(bot.permissionMode).toBe("full_auto");
    expect(h.store.auditLog.list(1)[0]).toMatchObject({
      action: "bot.mode_changed",
      detail: { from: "ask", to: "full_auto" },
    });
  });

  test("new bots can ask the team and use helpers, and creation is audited", () => {
    const h = harness();
    expect(h.bot).toMatchObject({ canAskTeam: true, helpersAllowed: true, permissionMode: "ask" });
    expect(h.store.auditLog.list(50).some((e) => e.action === "bot.created")).toBe(true);
  });

  test("bots.update accepts every field in its row of 6.2", () => {
    const h = harness();
    const bot = h.runtime.bots.update({
      id: h.bot.id,
      name: "Kivo Two",
      avatar: { shape: "fox", color: "amber" },
      job: "Plan the week",
      instructions: "Be brief.",
      hidden: true,
      pinned: true,
      canAskTeam: false,
      allowedAppIds: ["notion"],
      helpersAllowed: false,
      helperConnectionIds: ["mock-b"],
      model: "mock-a-large",
      effort: "high",
      permissionMode: "auto_edit",
      workspacePath: "/tmp/kivobot-test/elsewhere",
      loadProjectInstructions: true,
    });
    expect(bot).toMatchObject({
      name: "Kivo Two",
      avatar: { shape: "fox", color: "amber" },
      job: "Plan the week",
      instructions: "Be brief.",
      hidden: true,
      pinned: true,
      canAskTeam: false,
      allowedAppIds: ["notion"],
      helpersAllowed: false,
      helperConnectionIds: ["mock-b"],
      model: "mock-a-large",
      effort: "high",
      permissionMode: "auto_edit",
      workspacePath: "/tmp/kivobot-test/elsewhere",
      loadProjectInstructions: true,
    });
    const cleared = h.runtime.bots.update({
      id: h.bot.id,
      job: null,
      instructions: null,
      allowedAppIds: null,
      helperConnectionIds: null,
      model: null,
      effort: null,
    });
    expect(cleared).toMatchObject({
      job: null,
      instructions: null,
      allowedAppIds: null,
      helperConnectionIds: null,
      model: null,
      effort: null,
    });
  });

  test("deleting a bot ends its runs, helpers included", async () => {
    const h = harness();
    const parent = h.send("work").run;
    await h.until(() => h.status(parent.id) === "running");
    h.engine.last().end();
    await h.runtime.orchestrator.whenEnded(parent.id);
    const child = h.runtime.orchestrator.startRun({
      botId: h.bot.id,
      trigger: "helper",
      request: "brief",
      parentRunId: parent.id,
      helper: {
        connectionId: "mock-b",
        model: null,
        effort: null,
        role: "do",
        title: "Help",
        mayChangeFiles: false,
      },
      session: {
        connectionId: "mock-b",
        model: null,
        effort: null,
        instructions: "helper",
      },
    });
    await h.until(() => h.status(child.id) === "running");
    await h.runtime.bots.delete(h.bot.id);
    expect(h.engineB.last().disposed).toBe(true);
    expect(h.store.bots.get(h.bot.id)).toBeNull();
    expect(h.store.auditLog.list(1)[0]).toMatchObject({ action: "bot.deleted" });
    await h.runtime.stop();
  });
});
