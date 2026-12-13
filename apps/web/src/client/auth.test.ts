import { afterEach, beforeEach, describe, expect, test } from "bun:test";
import { type ExchangeDeps, exchangeLaunchKey } from "./auth";

// The launch key trade (T46 item 7): one dropped request must not leave the page signed out.

interface FakeWindow {
  location: { hash: string; pathname: string; search: string };
  history: { replaceState(state: unknown, title: string, url: string): void };
}

const g = globalThis as unknown as { window?: FakeWindow };
let saved: FakeWindow | undefined;

function page(hash: string): FakeWindow {
  const win: FakeWindow = {
    location: { hash, pathname: "/", search: "" },
    history: {
      replaceState(_state, _title, url) {
        win.location.hash = url.includes("#") ? url.slice(url.indexOf("#")) : "";
      },
    },
  };
  g.window = win;
  return win;
}

function memoryStorage() {
  const map = new Map<string, string>();
  return {
    map,
    getItem: (k: string) => map.get(k) ?? null,
    setItem: (k: string, v: string) => void map.set(k, v),
    removeItem: (k: string) => void map.delete(k),
  };
}

/** A fetch that answers from a script: a status, or "drop" for a network error. */
function scripted(answers: Array<number | "drop">) {
  const calls: Array<{ key: string }> = [];
  const fetch: ExchangeDeps["fetch"] = async (_input, init) => {
    calls.push(JSON.parse(String(init.body)) as { key: string });
    const answer = answers[calls.length - 1] ?? 200;
    if (answer === "drop") throw new TypeError("Failed to fetch");
    return new Response("{}", { status: answer });
  };
  return { fetch, calls };
}

beforeEach(() => {
  saved = g.window;
});
afterEach(() => {
  g.window = saved;
});

describe("exchangeLaunchKey", () => {
  test("takes the key out of the address bar and trades it once", async () => {
    const win = page("#k=abc-123");
    const storage = memoryStorage();
    const net = scripted([200]);
    await exchangeLaunchKey({ fetch: net.fetch, storage, sleep: async () => {} });
    expect(win.location.hash).toBe("");
    expect(net.calls).toEqual([{ key: "abc-123" }]);
    expect(storage.map.size).toBe(0);
  });

  test("tries again after a dropped request or a proxy error", async () => {
    page("#k=abc");
    const storage = memoryStorage();
    const net = scripted(["drop", 502, 200]);
    const waits: number[] = [];
    await exchangeLaunchKey({
      fetch: net.fetch,
      storage,
      sleep: async (ms) => void waits.push(ms),
    });
    expect(net.calls).toHaveLength(3);
    expect(waits).toEqual([200, 500]);
    expect(storage.map.size).toBe(0);
  });

  test("a refused key is not tried again", async () => {
    page("#k=abc");
    const net = scripted([401]);
    await exchangeLaunchKey({ fetch: net.fetch, storage: memoryStorage(), sleep: async () => {} });
    expect(net.calls).toHaveLength(1);
  });

  test("gives up after four tries", async () => {
    page("#k=abc");
    const net = scripted(["drop", "drop", "drop", "drop", 200]);
    await exchangeLaunchKey({ fetch: net.fetch, storage: memoryStorage(), sleep: async () => {} });
    expect(net.calls).toHaveLength(4);
  });

  test("a reload during the trade picks the key up from this tab's storage", async () => {
    page("#k=abc");
    const storage = memoryStorage();
    // The page reloads before the first answer arrives: the trade never ends.
    const never: ExchangeDeps["fetch"] = () => new Promise<Response>(() => {});
    void exchangeLaunchKey({ fetch: never, storage, sleep: async () => {} });
    await Promise.resolve();
    expect(storage.map.get("kivobot.launchKey")).toBe("abc");

    page("");
    const net = scripted([200]);
    await exchangeLaunchKey({ fetch: net.fetch, storage, sleep: async () => {} });
    expect(net.calls).toEqual([{ key: "abc" }]);
    expect(storage.map.size).toBe(0);
  });

  test("a try that hangs gives up after its time limit and is not tried again", async () => {
    page("#k=abc");
    const storage = memoryStorage();
    let calls = 0;
    const hang: ExchangeDeps["fetch"] = (_input, init) => {
      calls++;
      return new Promise<Response>((_resolve, reject) => {
        init.signal?.addEventListener("abort", () => reject(init.signal?.reason));
      });
    };
    const started = Date.now();
    await exchangeLaunchKey({ fetch: hang, storage, sleep: async () => {}, tryMs: 30 });
    expect(Date.now() - started).toBeLessThan(2_000);
    expect(calls).toBe(1);
    expect(storage.map.size).toBe(0);
  });

  test("no key, no request", async () => {
    page("");
    const net = scripted([200]);
    await exchangeLaunchKey({ fetch: net.fetch, storage: memoryStorage(), sleep: async () => {} });
    expect(net.calls).toHaveLength(0);
  });
});
