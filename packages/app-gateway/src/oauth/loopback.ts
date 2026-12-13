/** What the callback page tells the browser. */
export type CallbackOutcome = "signed_in" | "cancelled" | "failed" | "refused";

const PAGES: Record<CallbackOutcome, { status: number; title: string; text: string }> = {
  signed_in: {
    status: 200,
    title: "Signed in",
    text: "You are signed in. You can close this tab and go back to KivoBot.",
  },
  cancelled: {
    status: 200,
    title: "Sign-in cancelled",
    text: "The sign-in was cancelled. You can close this tab.",
  },
  failed: {
    status: 200,
    title: "Sign-in failed",
    text: "The sign-in did not finish. Go back to KivoBot and try again.",
  },
  refused: {
    status: 400,
    title: "Link not valid",
    text: "This sign-in link is not valid. Go back to KivoBot and start again.",
  },
};

/**
 * The address the app's sign-in page sends the browser back to: `http://127.0.0.1:<port>/callback`
 * on a random free port, for one sign-in (master plan 7.7). The page it shows repeats nothing
 * from the address, so the code never ends up in the page or a referrer.
 */
export class LoopbackListener {
  private stopped = false;

  private constructor(
    private readonly server: ReturnType<typeof Bun.serve>,
    readonly redirectUrl: string,
  ) {}

  static start(
    onCallback: (params: URLSearchParams) => Promise<CallbackOutcome>,
  ): LoopbackListener {
    const server = Bun.serve({
      hostname: "127.0.0.1",
      port: 0,
      async fetch(req) {
        const url = new URL(req.url);
        if (req.method !== "GET" || url.pathname !== "/callback") {
          return new Response("Not found", { status: 404 });
        }
        let outcome: CallbackOutcome;
        try {
          outcome = await onCallback(url.searchParams);
        } catch {
          outcome = "failed";
        }
        return page(outcome);
      },
    });
    return new LoopbackListener(server, `http://127.0.0.1:${server.port}/callback`);
  }

  /** Stops listening. A response being written still finishes. */
  stop(): void {
    if (this.stopped) return;
    this.stopped = true;
    void this.server.stop();
  }
}

function page(outcome: CallbackOutcome): Response {
  const { status, title, text } = PAGES[outcome];
  const html = `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><title>${title} · KivoBot</title><style>body{font:16px/1.5 -apple-system,system-ui,sans-serif;margin:0;display:grid;place-items:center;min-height:100vh;background:#f6f5f2;color:#1c1b19}@media (prefers-color-scheme:dark){body{background:#151413;color:#ecebe8}}main{max-width:28rem;padding:2rem}</style></head><body><main><h1>${title}</h1><p>${text}</p></main></body></html>`;
  return new Response(html, {
    status,
    headers: {
      "content-type": "text/html; charset=utf-8",
      "cache-control": "no-store",
      "referrer-policy": "no-referrer",
      "x-frame-options": "DENY",
      "x-content-type-options": "nosniff",
    },
  });
}
