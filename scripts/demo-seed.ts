// `bun run scripts/demo-seed.ts`: sets up the demo team of the product brief. It creates Kivo
// (the primary bot), Researcher, and Scout on the best ready connections, gives each a job,
// and sends each one first message.
//
//   Kivo        Claude Code, else the best ready connection
//   Researcher  Codex, else the best ready connection
//   Scout       OpenCode on its default free model, else the best ready connection
//
// It refuses to run on a data folder that already has bots. It starts its own daemon on that
// folder on a free port, so KivoBot must not be running on the same folder; the daemon's lock
// stops a second one. It waits for the three first replies, then stops the daemon. Start the
// app afterwards with `bun run dev` or `bun run start`.
//
// Each first message is one real turn on each engine. --no-messages skips them.
//
// Usage:
//   bun run scripts/demo-seed.ts [--data <folder>] [--name <your name>] [--cheap]
//                                [--no-messages] [--dev]
//
//   --data     the data folder. Default: KIVOBOT_DATA_DIR, else the app's own folder.
//   --name     what the bots call you. Without it, the first run still asks for your name and
//              then opens Kivo, which already exists.
//   --cheap    the cheapest models: a Haiku model on Claude Code, the lowest effort on Codex.
//   --dev      use the mock connections only (KIVOBOT_DEV=1, KIVOBOT_ENGINES=none). For tests.

import { randomUUID } from "node:crypto";
import { homedir } from "node:os";
import { join, resolve } from "node:path";
import type { Bot, Connection, ModelInfo, RpcMethod } from "../packages/contracts/src/index";
import { defaultDataDir } from "../packages/engine-kit/src/platform/index";

const ROOT = resolve(import.meta.dir, "..");

function flag(name: string): boolean {
  return process.argv.includes(name);
}
function option(name: string): string | undefined {
  const at = process.argv.indexOf(name);
  return at > -1 ? process.argv[at + 1] : undefined;
}

const dev = flag("--dev");
const cheap = flag("--cheap");
const sendMessages = !flag("--no-messages");
const userName = option("--name");
const dataDir = resolve(option("--data") ?? process.env.KIVOBOT_DATA_DIR ?? defaultDataDir());

interface Member {
  name: string;
  avatar: Bot["avatar"];
  prefer: string[];
  isPrimary: boolean;
  job: string;
  firstMessage: string;
}

// Engine order when the preferred one is not ready: master plan 5.1, J1.
const BEST = ["claude", "codex", "opencode", "mock-a", "mock-b"];

const TEAM: Member[] = [
  {
    name: "Kivo",
    avatar: { shape: "crane", color: "teal" },
    prefer: ["claude", "mock-a"],
    isPrimary: true,
    job: "Lead the team. Take my requests and hand parts to the other bots.",
    firstMessage: "Hi Kivo. You lead my team. In one short line, what would you like to own?",
  },
  {
    name: "Researcher",
    avatar: { shape: "fox", color: "indigo" },
    prefer: ["codex", "mock-b"],
    isPrimary: false,
    job: "Answer research questions in five lines or fewer.",
    firstMessage:
      "Hi Researcher. Your job is short research answers. Reply with one line to confirm.",
  },
  {
    name: "Scout",
    avatar: { shape: "kite", color: "amber" },
    prefer: ["opencode", "mock-b"],
    isPrimary: false,
    job: "Check small things quickly and report back in one line.",
    firstMessage: "Hi Scout. Your job is quick checks. Reply with one line to confirm.",
  },
];

// ---- A small RPC client over the daemon's WebSocket (master plan 6.2).

class Client {
  private nextId = 1;
  private pending = new Map<
    number,
    { resolve: (v: unknown) => void; reject: (e: Error) => void }
  >();
  private constructor(private readonly ws: WebSocket) {}

  static async connect(origin: string, cookie: string): Promise<Client> {
    const ws = new WebSocket(`${origin.replace("http", "ws")}/ws`, {
      headers: { origin, cookie },
    } as unknown as string[]);
    const client = new Client(ws);
    ws.addEventListener("message", (msg) => client.onFrame(JSON.parse(String(msg.data))));
    await new Promise<void>((ok, fail) => {
      ws.addEventListener("open", () => ok(), { once: true });
      ws.addEventListener("error", () => fail(new Error("The daemon refused the connection.")), {
        once: true,
      });
    });
    return client;
  }

  call<T>(m: RpcMethod, p: unknown): Promise<T> {
    const id = this.nextId++;
    this.ws.send(JSON.stringify({ t: "req", id, m, p }));
    return new Promise<T>((ok, fail) => {
      this.pending.set(id, { resolve: ok as (v: unknown) => void, reject: fail });
    });
  }

  close(): void {
    this.ws.close();
  }

  private onFrame(frame: {
    t: string;
    id?: number;
    ok?: boolean;
    r?: unknown;
    e?: { code: string; message: string };
  }) {
    if (frame.t !== "res" || frame.id === undefined) return;
    const waiter = this.pending.get(frame.id);
    if (!waiter) return;
    this.pending.delete(frame.id);
    if (frame.ok) waiter.resolve(frame.r);
    else waiter.reject(new Error(`${frame.e?.code}: ${frame.e?.message}`));
  }
}

type Snapshot = { bots: Bot[]; connections: Connection[] };

function ready(c: Connection): boolean {
  return c.enabled && (c.state === "connected" || c.state === "untested_version");
}

function pick(member: Member, connections: Connection[]): Connection | null {
  const byId = new Map(connections.map((c) => [c.id, c]));
  for (const id of [...member.prefer, ...BEST]) {
    const c = byId.get(id);
    if (c && ready(c)) return c;
  }
  return null;
}

/** The model and effort for a bot. Scout on OpenCode takes a free model. --cheap picks the cheapest. */
function choose(connection: Connection, models: ModelInfo[]): { model?: string; effort?: string } {
  const visible = models.filter((m) => !m.hidden);
  if (connection.preset === "opencode") {
    const free = visible.filter((m) => m.tags.includes("free"));
    const model =
      free.find((m) => m.id === "opencode/deepseek-v4.1-flash-free") ??
      free.find((m) => m.isDefault) ??
      free[0];
    return model ? { model: model.id } : {};
  }
  if (!cheap) return {};
  if (connection.kind === "claude") {
    const haiku = visible.find((m) => /haiku/i.test(`${m.id} ${m.label}`));
    return haiku ? { model: haiku.id } : {};
  }
  const base = visible.find((m) => m.isDefault) ?? visible[0];
  if (!base) return {};
  const lowest = base.efforts[0];
  return lowest ? { model: base.id, effort: lowest } : { model: base.id };
}

async function main(): Promise<number> {
  console.log(`demo-seed: data folder ${dataDir.replace(homedir(), "~")}`);
  const daemon = Bun.spawn(["bun", "run", join(ROOT, "apps/daemon/src/main.ts")], {
    cwd: ROOT,
    env: {
      ...process.env,
      KIVOBOT_PORT: "0",
      KIVOBOT_DATA_DIR: dataDir,
      KIVOBOT_OPEN: "0",
      ...(dev ? { KIVOBOT_DEV: "1", KIVOBOT_ENGINES: "none" } : { KIVOBOT_DEV: "0" }),
    },
    stdout: "pipe",
    stderr: "pipe",
  });

  let printed = "";
  const reader = daemon.stdout.getReader();
  const decoder = new TextDecoder();
  let launch: URL | null = null;
  while (launch === null) {
    const { value, done } = await reader.read();
    if (done) {
      const err = await new Response(daemon.stderr).text();
      console.error(
        `demo-seed: the daemon did not start. Is KivoBot running on this folder?\n${printed}${err}`,
      );
      return 1;
    }
    printed += decoder.decode(value, { stream: true });
    const match = /Open (http:\/\/\S+)/.exec(printed);
    if (match?.[1]) launch = new URL(match[1]);
  }
  void (async () => {
    // Keep the pipe drained so the daemon never blocks on a full buffer.
    for (;;) if ((await reader.read()).done) return;
  })();

  let client: Client | null = null;
  try {
    const origin = launch.origin;
    const res = await fetch(`${origin}/auth/exchange`, {
      method: "POST",
      headers: { origin, "content-type": "application/json" },
      body: JSON.stringify({ key: launch.hash.replace("#k=", "") }),
    });
    if (res.status !== 200) throw new Error(`sign-in to the daemon failed with ${res.status}`);
    const cookie = (res.headers.get("set-cookie") ?? "").split(";")[0] ?? "";
    client = await Client.connect(origin, cookie);

    let snapshot = await client.call<Snapshot>("app.snapshot", {});
    if (snapshot.bots.length > 0) {
      console.error(
        `demo-seed: this data folder already has ${snapshot.bots.length} bot(s). Nothing was changed. Use an empty folder with --data.`,
      );
      return 2;
    }

    // The engine checks run after start. A refresh answers once they have finished.
    const refreshed = await client.call<{ connections: Connection[] }>("connections.refresh", {});
    snapshot = { ...snapshot, connections: refreshed.connections };
    console.log("demo-seed: connections");
    for (const c of snapshot.connections) console.log(`  ${c.label}: ${c.state}`);

    const created: Array<{ member: Member; bot: Bot }> = [];
    for (const member of TEAM) {
      const connection = pick(member, snapshot.connections);
      if (!connection) {
        console.error(
          `demo-seed: no ready connection for ${member.name}. Sign in to an engine first.`,
        );
        return 3;
      }
      const { models } = await client.call<{ models: ModelInfo[] }>("connections.models", {
        connectionId: connection.id,
      });
      const { model, effort } = choose(connection, models);
      let bot = await client.call<Bot>("bots.create", {
        name: member.name,
        avatar: member.avatar,
        connectionId: connection.id,
        ...(model ? { model } : {}),
        ...(member.isPrimary ? { isPrimary: true } : {}),
      });
      bot = await client.call<Bot>("bots.update", {
        id: bot.id,
        job: member.job,
        ...(effort ? { effort } : {}),
      });
      created.push({ member, bot });
      console.log(
        `demo-seed: created ${bot.name} on ${connection.label}${bot.model ? `, model ${bot.model}` : ""}${bot.effort ? `, ${bot.effort} effort` : ""}`,
      );
    }

    if (userName) {
      await client.call("app.setSettings", { userName, onboardingDone: true });
      console.log("demo-seed: saved your name, so the app skips the first run");
    }

    if (sendMessages) {
      for (const { member, bot } of created) {
        await client.call("chat.send", {
          botId: bot.id,
          text: member.firstMessage,
          clientId: randomUUID(),
        });
      }
      console.log("demo-seed: sent the first messages. Waiting for the replies (up to 3 minutes).");
      const busy = new Set(["thinking", "working", "waiting_approval", "waiting_user"]);
      const deadline = Date.now() + 180_000;
      await Bun.sleep(1_000);
      for (;;) {
        const now = await client.call<Snapshot>("app.snapshot", {});
        const mine = now.bots.filter((b) => created.some((c) => c.bot.id === b.id));
        const waiting = mine.filter((b) => b.status.needsYou);
        if (waiting.length > 0) {
          console.log(
            `demo-seed: ${waiting.map((b) => b.name).join(", ")} asked you something. Answer it in the app.`,
          );
        }
        if (mine.every((b) => !busy.has(b.status.state)) || waiting.length > 0) {
          for (const b of mine) console.log(`  ${b.name}: ${b.status.state}. ${b.status.preview}`);
          break;
        }
        if (Date.now() > deadline) {
          console.log(
            "demo-seed: still working after 3 minutes. Stopping; those runs show as interrupted.",
          );
          break;
        }
        await Bun.sleep(1_000);
      }
    }
    console.log("demo-seed: done. Start the app with `bun run dev`.");
    return 0;
  } finally {
    client?.close();
    daemon.kill("SIGTERM");
    await daemon.exited;
  }
}

process.exit(await main());
