// The launch link carries a one-time key after `#k=` (master plan 7.1). The page trades it
// for a session cookie, then removes it from the address bar so a reload or a copied link
// does not reuse it.
//
// The trade must not be lost to one dropped request: a key that never reached the daemon is
// still good, but the address bar no longer has it, so the page would stay signed out (T46,
// the cause of a browser test that timed out under load). So a network error or a gateway
// error is tried again, and the key waits in this tab's session storage until the daemon has
// answered, in case the page reloads in between. A refused key is dropped at once.
//
// The page waits for this before its first render, so each try gives up after 5 s. A daemon
// that hung once is not asked again: the page renders and shows that it is signed out.

const PENDING_KEY = "kivobot.launchKey";
/** Waits before each retry, in ms. Four tries in all, about two seconds. */
const RETRY_WAITS = [200, 500, 1_000];
/** How long one try may take. */
export const TRY_MS = 5_000;

type Fetch = (input: string, init: RequestInit) => Promise<Response>;

export interface ExchangeDeps {
  fetch: Fetch;
  storage: Pick<Storage, "getItem" | "setItem" | "removeItem"> | null;
  sleep: (ms: number) => Promise<void>;
  /** How long one try may take. TRY_MS unless a test says otherwise. */
  tryMs?: number;
}

function defaultDeps(): ExchangeDeps {
  let storage: ExchangeDeps["storage"] = null;
  try {
    storage = window.sessionStorage;
  } catch {
    storage = null;
  }
  return {
    fetch: (input, init) => window.fetch(input, init),
    storage,
    sleep: (ms) => new Promise((resolve) => setTimeout(resolve, ms)),
  };
}

/** A key in the address bar, else one a reload interrupted. Null when there is none. */
function takeKey(storage: ExchangeDeps["storage"]): string | null {
  const match = /^#k=([\w-]+)$/.exec(window.location.hash);
  if (match?.[1]) {
    window.history.replaceState(null, "", window.location.pathname + window.location.search);
    safely(() => storage?.setItem(PENDING_KEY, match[1] as string));
    return match[1];
  }
  const pending = safely(() => storage?.getItem(PENDING_KEY) ?? null) ?? null;
  return pending && /^[\w-]+$/.test(pending) ? pending : null;
}

function safely<T>(run: () => T): T | undefined {
  try {
    return run();
  } catch {
    return undefined;
  }
}

/** 502, 503, and 504 come from a proxy in front of the daemon, not from the daemon. */
function worthRetry(status: number): boolean {
  return status === 502 || status === 503 || status === 504;
}

export async function exchangeLaunchKey(deps: ExchangeDeps = defaultDeps()): Promise<void> {
  const key = takeKey(deps.storage);
  if (!key) return;
  for (let attempt = 0; ; attempt++) {
    let retry = false;
    try {
      const res = await deps.fetch("/auth/exchange", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ key }),
        credentials: "same-origin",
        signal: AbortSignal.timeout(deps.tryMs ?? TRY_MS),
      });
      retry = worthRetry(res.status);
    } catch (error) {
      // Dropped: try again. Timed out: the daemon hangs, so stop and let the page render.
      retry = !(error instanceof DOMException && error.name === "TimeoutError");
    }
    const wait = RETRY_WAITS[attempt];
    if (!retry || wait === undefined) break;
    await deps.sleep(wait);
  }
  // Answered, refused, or out of tries: the socket's own check reports what is wrong.
  safely(() => deps.storage?.removeItem(PENDING_KEY));
}
