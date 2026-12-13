import { connect, createServer, type Socket } from "node:net";

// A SOCKS5 proxy on 127.0.0.1, one per open bot browser (M2, T42). Chromium sends every
// connection through it: pages, redirects, frames, workers, and web sockets. Each one is
// checked before it is made, so a page cannot reach the local network by a redirect, which the
// Playwright route does not see. Chromium sends host names, so the proxy does the DNS.

export interface SocksProxy {
  /** For Chromium's --proxy-server. */
  server: string;
  close(): Promise<void>;
}

/**
 * Whether a connection to this host and port may be made: the exact IP addresses to connect
 * to, resolved and checked once, tried in order, or null to refuse. Connecting to those
 * addresses, not the name again, means a name cannot pass the check and then resolve
 * somewhere else.
 */
export type ConnectCheck = (host: string, port: number) => Promise<string[] | null>;

const VERSION = 5;
const NO_AUTH = 0;
const NO_METHOD = 0xff;
const CONNECT = 1;
const REPLY = {
  ok: 0,
  failure: 1,
  notAllowed: 2,
  hostUnreachable: 4,
  refused: 5,
  commandNotSupported: 7,
  addressNotSupported: 8,
} as const;

function reply(socket: Socket, code: number): void {
  socket.write(Buffer.from([VERSION, code, 0, 1, 0, 0, 0, 0, 0, 0]));
}

/** The request's host and port, or null until the whole request has arrived. */
function parseRequest(
  buf: Buffer,
): { host: string; port: number; used: number } | { error: number } | null {
  if (buf.length < 4) return null;
  if (buf[0] !== VERSION) return { error: REPLY.failure };
  if (buf[1] !== CONNECT) return { error: REPLY.commandNotSupported };
  const type = buf[3];
  let host: string;
  let at: number;
  if (type === 1) {
    if (buf.length < 10) return null;
    host = [...buf.subarray(4, 8)].join(".");
    at = 8;
  } else if (type === 3) {
    const length = buf[4] ?? 0;
    if (buf.length < 5 + length + 2) return null;
    host = buf.subarray(5, 5 + length).toString("latin1");
    at = 5 + length;
  } else if (type === 4) {
    if (buf.length < 22) return null;
    const words: string[] = [];
    for (let i = 0; i < 8; i++) words.push(buf.readUInt16BE(4 + i * 2).toString(16));
    host = words.join(":");
    at = 20;
  } else {
    return { error: REPLY.addressNotSupported };
  }
  return { host, port: buf.readUInt16BE(at), used: at + 2 };
}

export async function startSocksProxy(check: ConnectCheck): Promise<SocksProxy> {
  const open = new Set<Socket>();
  const server = createServer((client) => {
    open.add(client);
    client.on("close", () => open.delete(client));
    client.on("error", () => client.destroy());
    let stage: "greeting" | "request" | "piping" = "greeting";
    let buf = Buffer.alloc(0);

    const onData = (chunk: Buffer) => {
      buf = Buffer.concat([buf, chunk]);
      if (stage === "greeting") {
        if (buf.length < 2) return;
        const count = buf[1] ?? 0;
        if (buf.length < 2 + count) return;
        const methods = [...buf.subarray(2, 2 + count)];
        buf = buf.subarray(2 + count);
        if (!methods.includes(NO_AUTH)) {
          client.end(Buffer.from([VERSION, NO_METHOD]));
          return;
        }
        client.write(Buffer.from([VERSION, NO_AUTH]));
        stage = "request";
      }
      if (stage !== "request") return;
      const request = parseRequest(buf);
      if (request === null) return;
      if ("error" in request) {
        reply(client, request.error);
        client.end();
        return;
      }
      stage = "piping";
      client.off("data", onData);
      client.pause();
      const rest = buf.subarray(request.used);
      void check(request.host, request.port)
        .catch(() => null)
        .then((addresses) => {
          if (addresses === null || addresses.length === 0) {
            reply(client, REPLY.notAllowed);
            client.end();
            return;
          }
          /** Tries each checked address in turn, as a browser does for a name with several. */
          const attempt = (i: number) => {
            const upstream = connect({ host: addresses[i] as string, port: request.port });
            open.add(upstream);
            let connected = false;
            upstream.once("error", (error: NodeJS.ErrnoException) => {
              upstream.destroy();
              if (connected) return;
              if (i + 1 < addresses.length && !client.destroyed) {
                attempt(i + 1);
                return;
              }
              reply(client, error.code === "ECONNREFUSED" ? REPLY.refused : REPLY.hostUnreachable);
              client.end();
            });
            upstream.on("close", () => {
              open.delete(upstream);
              if (connected) client.destroy();
            });
            upstream.once("connect", () => {
              connected = true;
              client.on("close", () => upstream.destroy());
              reply(client, REPLY.ok);
              if (rest.length > 0) upstream.write(rest);
              client.pipe(upstream);
              upstream.pipe(client);
              client.resume();
            });
          };
          attempt(0);
        });
    };
    client.on("data", onData);
  });
  await new Promise<void>((resolve, reject) => {
    server.once("error", reject);
    server.listen(0, "127.0.0.1", () => resolve());
  });
  const address = server.address();
  const port = typeof address === "object" && address ? address.port : 0;
  return {
    server: `socks5://127.0.0.1:${port}`,
    close: () =>
      new Promise<void>((resolve) => {
        for (const socket of open) socket.destroy();
        server.close(() => resolve());
      }),
  };
}
