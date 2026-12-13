import { afterAll, beforeAll, expect, test } from "bun:test";
import { connect, createServer, type Server } from "node:net";
import { startSocksProxy } from "./proxy";

// The SOCKS5 proxy, spoken to by hand the way Chromium speaks to it.

let echo: Server;
let echoPort = 0;

beforeAll(async () => {
  echo = createServer((s) => s.on("data", (d) => s.write(d)));
  await new Promise<void>((r) => echo.listen(0, "127.0.0.1", () => r()));
  const address = echo.address();
  echoPort = typeof address === "object" && address ? address.port : 0;
});
afterAll(() => echo.close());

/** Greets, asks for host:port by name, sends "ping", and returns the reply code and what came back. */
async function through(proxyServer: string, host: string, port: number) {
  const proxyPort = Number(proxyServer.split(":").at(-1));
  const socket = connect({ host: "127.0.0.1", port: proxyPort });
  const chunks: Buffer[] = [];
  socket.on("data", (d: Buffer) => chunks.push(d));
  await new Promise<void>((r) => socket.once("connect", () => r()));
  socket.write(Buffer.from([5, 1, 0]));
  const name = Buffer.from(host, "latin1");
  const portBytes = Buffer.alloc(2);
  portBytes.writeUInt16BE(port);
  socket.write(Buffer.concat([Buffer.from([5, 1, 0, 3, name.length]), name, portBytes]));
  socket.write("ping");
  await Bun.sleep(150);
  socket.destroy();
  const all = Buffer.concat(chunks);
  return { greeting: all[1], code: all[3], rest: all.subarray(12).toString() };
}

test("an allowed connection is piped, with bytes sent early kept", async () => {
  const asked: string[] = [];
  const proxy = await startSocksProxy(async (host, port) => {
    asked.push(`${host}:${port}`);
    // The first address refuses; the proxy tries the next one, never the name.
    return ["::1", "127.0.0.1"];
  });
  // The name is checked once and the connection goes to the address the check returned.
  const result = await through(proxy.server, "shop.test", echoPort);
  expect(result).toEqual({ greeting: 0, code: 0, rest: "ping" });
  expect(asked).toEqual([`shop.test:${echoPort}`]);
  await proxy.close();
});

test("a refused connection gets 'not allowed' and is never made", async () => {
  let made = 0;
  echo.once("connection", () => made++);
  const proxy = await startSocksProxy(async () => null);
  const result = await through(proxy.server, "localhost", echoPort);
  expect(result.code).toBe(2);
  expect(made).toBe(0);
  await proxy.close();
});
