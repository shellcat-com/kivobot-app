import type { Page } from "@playwright/test";
import { chatLog, endShot, finishFirstRun, launch, send } from "./support/app";
import type { TestDaemon } from "./support/daemon";
import { expect, test } from "./support/fixtures";

// J20, master plan 5.1: Cmd+B opens the team board. The user answers an approval there and
// presses Pause all. No new run starts until they turn it off.

test("J20 the team board: an approval answered there, and Pause all", async ({
  page,
  daemon,
}, testInfo) => {
  await finishFirstRun(page, daemon);
  await send(page, "Kivo", "/mock approval");
  await expect(page.getByRole("button", { name: "Allow once" })).toBeVisible();

  await page.keyboard.press("ControlOrMeta+b");
  await expect(page.getByRole("heading", { name: "Team board" })).toBeVisible();
  const needsYou = page.getByRole("region", { name: /^Needs you/ });
  await expect(needsYou.getByRole("article")).toHaveCount(1);
  await needsYou.getByRole("button", { name: "Allow once" }).click();
  await expect(needsYou.getByRole("article")).toHaveCount(0);
  await expect(page.getByRole("region", { name: /^Done today/ }).getByRole("article")).toHaveCount(
    1,
    {
      timeout: 15_000,
    },
  );

  const pause = page.getByRole("switch", { name: "Pause all" });
  await pause.click();
  await expect(pause).toBeChecked();

  // A message sent while paused waits.
  await page.keyboard.press("ControlOrMeta+b");
  await send(page, "Kivo", "/mock hello while paused");
  const log = chatLog(page, "Kivo");
  await expect(log.getByText("/mock hello while paused")).toBeVisible();
  await page.waitForTimeout(1_500);
  await expect(log.getByText(/You wrote: "while paused"/)).toHaveCount(0);

  await page.keyboard.press("ControlOrMeta+b");
  const waiting = page.getByRole("region", { name: /^Waiting/ });
  await expect(waiting.getByRole("article")).toHaveCount(1);
  await expect(waiting).toContainText("Starts when Pause all is off");
  await endShot(page, testInfo, "j20-paused");

  await page.getByRole("switch", { name: "Pause all" }).click();
  await expect(waiting.getByRole("article")).toHaveCount(0, { timeout: 15_000 });
  await page.keyboard.press("ControlOrMeta+b");
  await expect(log.getByText(/You wrote: "while paused"/)).toBeVisible();
  await endShot(page, testInfo, "j20-team-board");
});

// The rest of the board (task T18): every column, a card that changes column, the keyboard,
// Stop all, the Paused marks, and a long Done today list. These need several bots at work at
// once and a run stopped from outside the page, so the set-up and the messages go through a
// second socket that the page opens with its own cookie. Every check is on the page.

interface BotRow {
  id: string;
  name: string;
}

interface SentRun {
  run: { id: string; botId: string };
}

/** One request over a second socket the page opens. The page's cookie and origin allow it. */
async function rpc<T = unknown>(page: Page, m: string, p: unknown): Promise<T> {
  return page.evaluate(
    async ({ m, p }) => {
      // biome-ignore lint/suspicious/noExplicitAny: a test-only socket kept on the window.
      const w = window as any;
      if (!w.__board) {
        const ws: WebSocket = await new Promise((res, rej) => {
          const s = new WebSocket(`ws://${location.host}/ws`);
          s.onmessage = (e) => {
            if (JSON.parse(e.data).t === "hello") res(s);
          };
          s.onerror = () => rej(new Error("socket error"));
        });
        const pending = new Map<number, (f: unknown) => void>();
        ws.addEventListener("message", (e) => {
          const f = JSON.parse(e.data);
          if (f.t === "res") pending.get(f.id)?.(f);
        });
        w.__board = { ws, pending, id: 900_000 };
      }
      const id = w.__board.id++;
      const frame = await new Promise<{
        ok: boolean;
        r: unknown;
        e: { code: string; message: string };
      }>((res) => {
        w.__board.pending.set(id, res);
        w.__board.ws.send(JSON.stringify({ t: "req", id, m, p }));
      });
      if (!frame.ok) throw new Error(`${frame.e.code}: ${frame.e.message}`);
      return frame.r;
    },
    { m, p },
  ) as Promise<T>;
}

/** Skips the first run and makes the bots, the first one as the primary bot. */
async function setUp(page: Page, daemon: TestDaemon, names: string[]): Promise<BotRow[]> {
  await launch(page, daemon);
  await page.waitForFunction(() => !location.hash.includes("k="));
  await rpc(page, "app.setSettings", {
    onboardingDone: true,
    userName: "Sam",
    maxConcurrentRuns: 3,
    animateAvatars: false,
  });
  const shapes = ["crane", "fox", "boat", "kite"];
  const colors = ["teal", "ember", "indigo", "lime"];
  const bots: BotRow[] = [];
  for (const [i, name] of names.entries()) {
    bots.push(
      await rpc<BotRow>(page, "bots.create", {
        name,
        avatar: { shape: shapes[i], color: colors[i] },
        connectionId: "mock-a",
        isPrimary: i === 0,
      }),
    );
  }
  await expect(page.getByTestId("app-shell")).toBeVisible();
  return bots;
}

let sent = 0;
function sendTo(page: Page, bot: BotRow, text: string): Promise<SentRun> {
  return rpc<SentRun>(page, "chat.send", {
    botId: bot.id,
    text,
    clientId: `j20-${Date.now()}-${sent++}`,
  });
}

const col = (name: string) => `[data-testid="board-column-${name}"]`;
const cardIn = (column: string, runId: string) =>
  `${col(column)} [data-testid="run-card"][data-run-id="${runId}"]`;

/** Waits until a column's heading count is `n`. */
async function expectCount(page: Page, column: string, n: number, timeout = 15_000) {
  await expect(page.locator(col(column))).toHaveAttribute("data-count", String(n), { timeout });
}

async function focused(page: Page): Promise<{ run: string | null; col: string | null }> {
  return page.evaluate(() => {
    const el = document.activeElement as HTMLElement | null;
    return { run: el?.dataset.run ?? null, col: el?.dataset.col ?? null };
  });
}

test.describe("J20 the team board with three bots at work", () => {
  // Slow mock runs, so a long run is still going while the board is checked.
  test.use({ delayScale: 8 });

  test("columns, a card that changes column, the keyboard, Stop all, and Pause all", async ({
    page,
    daemon,
  }, testInfo) => {
    test.setTimeout(300_000);
    const [kivo, scout, writer] = (await setUp(page, daemon, ["Kivo", "Scout", "Writer"])) as [
      BotRow,
      BotRow,
      BotRow,
    ];

    // Cmd+B opens the board. Nothing has run yet: the empty state, with the roster beside it.
    await page.keyboard.press("ControlOrMeta+b");
    await expect(page.getByTestId("board-empty")).toBeVisible();
    await expect(page.getByTestId("sidebar")).toHaveCount(1);

    // A run that finishes, and one that fails, for Done today.
    await sendTo(page, writer, "/mock hello Say hello to the team");
    await sendTo(page, scout, "/mock crash Rebuild the index");
    await expectCount(page, "done", 2, 60_000);

    // Three bots run, one waits on an approval, and a second message waits its turn.
    const kivoLong = await sendTo(page, kivo, "/mock long Fix the failing parser tests");
    const scoutAppr = await sendTo(page, scout, "/mock approval Clean the build folder");
    const writerLong = await sendTo(page, writer, "/mock long Draft the launch post");
    const kivoQueued = await sendTo(page, kivo, "/mock hello Then update the changelog");
    await expect(page.locator(cardIn("needs_you", scoutAppr.run.id))).toHaveCount(1);
    await expectCount(page, "working", 2);
    await expect(page.locator(cardIn("waiting", kivoQueued.run.id))).toHaveCount(1);
    // The new Needs you card is announced.
    await expect(page.getByTestId("board-announcer")).toContainText("Scout needs you");
    // The failed run shows its reason in one line.
    await expect(
      page.locator(`${col("done")} [data-status="failed"] [data-testid="run-card-reason"]`),
    ).toHaveCount(1);
    await endShot(page, testInfo, "j20-all-columns");

    // A narrow window: the columns become tabs.
    await page.setViewportSize({ width: 390, height: 844 });
    await expect(page.getByTestId("board-tabs")).toBeVisible();
    await page.setViewportSize({ width: 1440, height: 900 });
    await expect(page.getByTestId("board-columns")).toBeVisible();

    // The approval is answered on the board. Its card moves from Needs you to Working.
    await page
      .locator(cardIn("needs_you", scoutAppr.run.id))
      .getByRole("button", { name: "Allow once" })
      .click();
    await expect(page.locator(cardIn("working", scoutAppr.run.id))).toHaveCount(1);
    await expectCount(page, "needs_you", 0);

    // Focus follows a card to its new column. Kivo's run is stopped from outside the page.
    await page.locator(`${cardIn("working", kivoLong.run.id)} [data-card-open]`).focus();
    await rpc(page, "runs.stop", { id: kivoLong.run.id });
    await expect(page.locator(cardIn("done", kivoLong.run.id))).toHaveCount(1);
    expect(await focused(page)).toEqual({ run: kivoLong.run.id, col: "done" });
    // The moved card is still the one Tab stop.
    await expect(page.locator('[data-card-open][tabindex="0"]')).toHaveAttribute(
      "data-run",
      kivoLong.run.id,
    );

    // Stop on a card stops that run. It moves to Done today as stopped.
    await page
      .locator(`${cardIn("working", writerLong.run.id)} [data-testid="run-card-stop"]`)
      .click();
    await expect(
      page.locator(`${cardIn("done", writerLong.run.id)}[data-status="cancelled"]`),
    ).toHaveCount(1);

    // The keyboard alone: arrows move between cards and columns, Enter opens the chat.
    await page.locator('[data-card-open][tabindex="0"]').focus();
    const before = (await focused(page)).col;
    // The Tab stop is the card that moved to Done today, the last column.
    await page.keyboard.press("ArrowLeft");
    const after = (await focused(page)).col;
    expect(after).not.toBeNull();
    expect(after).not.toBe(before);
    await page.keyboard.press("ArrowDown");
    await page.keyboard.press("ArrowUp");
    const target = await page.evaluate(
      () => document.activeElement?.closest("[data-run-id]")?.getAttribute("data-run-id") ?? null,
    );
    const targetBot = [kivoLong, scoutAppr, writerLong, kivoQueued].find(
      (r) => r.run.id === target,
    );
    expect(targetBot, "the focused card is one of the runs sent").toBeDefined();
    await page.keyboard.press("Enter");
    await expect(page.getByTestId("chat-area")).toHaveAttribute(
      "data-bot-id",
      targetBot?.run.botId ?? "",
    );
    await expect(page.getByTestId("team-board")).toHaveCount(0);

    // "Stop all" from the palette while the board is closed: the board opens, waits for its
    // list, and asks. It does not say "Nothing is running".
    await page.keyboard.press("ControlOrMeta+k");
    await expect(page.getByTestId("command-palette")).toBeVisible();
    await page.keyboard.type("Stop all");
    await page.keyboard.press("Enter");
    const confirm = page.getByTestId("stop-all-confirm");
    await expect(confirm).toBeVisible();
    await expect(page.locator('[role="dialog"] h2')).toHaveText(/Stop \d+ runs?\?/);
    await expect(page.getByTestId("team-board")).toHaveCount(1);
    await page.getByRole("dialog").getByRole("button", { name: "Cancel" }).click();
    await page.waitForTimeout(500);
    await expect(confirm).toHaveCount(0);

    // Stop all asks first and names the count. Then Working cards move to Done today as stopped.
    const working = await page
      .locator(`${col("working")} [data-testid="run-card"]`)
      .evaluateAll((els) => els.map((e) => e.getAttribute("data-run-id") ?? ""));
    expect(working.length).toBeGreaterThan(0);
    await page.getByTestId("stop-all").click();
    await expect(page.locator('[role="dialog"] h2')).toHaveText(/Stop \d+ runs?\?/);
    await confirm.click();
    for (const id of working) {
      await expect(page.locator(`${cardIn("done", id)}[data-status="cancelled"]`)).toHaveCount(1, {
        timeout: 20_000,
      });
    }

    // Kivo's queued message finishes, so every bot is idle.
    await expectCount(page, "working", 0, 60_000);
    await expectCount(page, "waiting", 0, 60_000);

    // Pause all: a banner on the board, a mark in the roster's header, and a new run waits.
    await page.getByTestId("pause-all").click();
    await expect(page.getByTestId("paused-banner")).toBeVisible();
    await expect(page.getByTestId("sidebar").getByTestId("paused-mark")).toHaveCount(1);
    const held = await sendTo(page, scout, "/mock hello Check the inbox");
    const heldCard = page.locator(cardIn("waiting", held.run.id));
    await expect(heldCard).toHaveCount(1);
    await page.waitForTimeout(3_000);
    await expect(heldCard).toHaveCount(1);
    await expect(heldCard.getByTestId("run-card-time")).toContainText(
      "Starts when Pause all is off",
    );
    await page.getByTestId("paused-banner").getByRole("button").click();
    await expect(heldCard).toHaveCount(0);
    await expect(page.getByTestId("paused-mark")).toHaveCount(0);

    // Cmd+B closes the board again.
    await page.keyboard.press("ControlOrMeta+b");
    await expect(page.getByTestId("team-board")).toHaveCount(0);
  });
});

test.describe("J20 a card opened just before the palette", () => {
  test.use({ delayScale: 0 });

  // A card opens its bot's chat at the run and puts focus on that row once it is drawn, some
  // frames later. The palette opened in that time must keep the focus, or the keys typed
  // next are lost. The card and mod+K are pressed in one browser task here, so the palette
  // is always open before the row is drawn.
  test("the palette keeps focus when the chat shows the card's run", async ({ page, daemon }) => {
    const [bot] = (await setUp(page, daemon, ["Kivo"])) as [BotRow];
    const sent = await sendTo(page, bot, "/mock hello Say hello to the team");
    await page.keyboard.press("ControlOrMeta+b");
    const open = page.locator(`${cardIn("done", sent.run.id)} [data-card-open]`);
    await expect(open).toHaveCount(1, { timeout: 30_000 });
    await open.evaluate((card: HTMLElement) => {
      card.click();
      // Cmd on a Mac, Ctrl elsewhere. The app acts on one of the two.
      for (const mod of [{ metaKey: true }, { ctrlKey: true }]) {
        window.dispatchEvent(
          new KeyboardEvent("keydown", { key: "k", bubbles: true, cancelable: true, ...mod }),
        );
      }
    });
    const input = page.getByTestId("command-palette").getByRole("combobox");
    await expect(input).toBeVisible();
    // The chat has found the run's row and finished with it.
    await expect(page.locator('[data-testid="chat-area"] [data-revealed="true"]')).toHaveCount(1);
    await page.evaluate(
      () => new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(() => r(null)))),
    );
    await expect(input).toBeFocused();
    await page.keyboard.type("Stop all");
    await expect(input).toHaveValue("Stop all");
  });
});

test.describe("J20 a long Done today list", () => {
  // No waits in the mock, so 200 runs finish quickly.
  test.use({ delayScale: 0 });

  test("200 finished runs are listed and the column scrolls smoothly", async ({ page, daemon }) => {
    test.setTimeout(240_000);
    const [bot] = (await setUp(page, daemon, ["Kivo"])) as [BotRow];
    for (let i = 0; i < 200; i++) await sendTo(page, bot, `/mock hello Task number ${i + 1}`);
    await page.keyboard.press("ControlOrMeta+b");
    await expect(page.getByTestId("team-board")).toBeVisible();
    await expect
      .poll(async () => Number(await page.getAttribute(col("done"), "data-count")), {
        timeout: 120_000,
      })
      .toBeGreaterThanOrEqual(200);

    // Scroll the column from top to bottom, 60 px a frame, and time each frame.
    const stats = await page.evaluate(async () => {
      const box = document.querySelector(
        '[data-testid="board-column-done"] .overflow-y-auto',
      ) as HTMLElement;
      const frames: number[] = [];
      let last = performance.now();
      while (box.scrollTop + box.clientHeight < box.scrollHeight - 1) {
        box.scrollTop += 60;
        await new Promise((r) => requestAnimationFrame(() => r(null)));
        const now = performance.now();
        frames.push(now - last);
        last = now;
      }
      frames.sort((a, b) => a - b);
      const at = (q: number) =>
        frames[Math.min(frames.length - 1, Math.floor(q * frames.length))] ?? 0;
      return { frames: frames.length, median: at(0.5), p95: at(0.95), max: at(1) };
    });
    expect(stats.frames, "the list is long enough to scroll").toBeGreaterThan(10);
    expect(stats.p95, `p95 frame time, of ${JSON.stringify(stats)}`).toBeLessThan(34);
  });
});
