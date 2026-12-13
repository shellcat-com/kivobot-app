import { describe, expect, test } from "bun:test";
import type { RpcMethod, ServerFrame } from "@kivobot/contracts";
import { examples } from "@kivobot/contracts/examples";
import { silentLogger } from "@kivobot/core/ports";
import type { Handler, RpcContext } from "../rpc";
import {
  handleFrame,
  type OutboundFilter,
  type Socket,
  type SocketData,
  SocketHub,
  send,
  sendEvent,
  sendLive,
} from "./protocol";

// A socket's filter and the "gone" mark (T54): what the hub sends to each socket, and that
// a dropped socket gets nothing more, not even the reply of a request that was running.

function fakeSocket(data: Partial<SocketData> = {}) {
  const frames: ServerFrame[] = [];
  const ws = {
    data: { id: 1, subscribed: true, ...data },
    send: (text: string) => void frames.push(JSON.parse(text) as ServerFrame),
  } as unknown as Socket;
  return { ws, frames };
}

const marker = examples.appEvents["connection.removed"];
const onlyBots: OutboundFilter = {
  event: (event) => (event.type === "bot.updated" ? event : marker),
  live: (event) => (event.type === "bot.activity" ? event : null),
};

describe("the hub and each socket's filter", () => {
  test("a socket with no filter hears everything; one with a filter hears what it allows", () => {
    const hub = new SocketHub();
    const mac = fakeSocket();
    const phone = fakeSocket({ id: 2, filter: onlyBots });
    hub.add(mac.ws);
    hub.add(phone.ws);
    hub.event(1, examples.appEvents["bot.updated"]);
    hub.event(2, examples.appEvents["settings.updated"]);
    hub.live(examples.liveEvents["terminal.data"]);
    hub.live(examples.liveEvents["bot.activity"]);
    expect(mac.frames.map((f) => (f.t === "evt" || f.t === "live" ? f.e.type : f.t))).toEqual([
      "bot.updated",
      "settings.updated",
      "terminal.data",
      "bot.activity",
    ]);
    // The phone still gets seq 2, as the marker, and never the terminal's output.
    expect(phone.frames).toEqual([
      { t: "evt", seq: 1, e: examples.appEvents["bot.updated"] },
      { t: "evt", seq: 2, e: marker },
      { t: "live", e: examples.liveEvents["bot.activity"] },
    ]);
  });

  test("a replay goes through the filter too", () => {
    const phone = fakeSocket({ filter: onlyBots });
    sendEvent(phone.ws, 5, examples.appEvents.notice);
    sendLive(phone.ws, examples.liveEvents["screen.frame"]);
    sendLive(phone.ws, examples.liveEvents["bot.activity"]);
    expect(phone.frames).toEqual([
      { t: "evt", seq: 5, e: marker },
      { t: "live", e: examples.liveEvents["bot.activity"] },
    ]);
  });

  test("a socket that was dropped gets nothing more", () => {
    const hub = new SocketHub();
    const phone = fakeSocket({ gone: true });
    hub.add(phone.ws);
    hub.event(1, examples.appEvents["bot.updated"]);
    hub.live(examples.liveEvents["bot.activity"]);
    send(phone.ws, { t: "hello", protocol: 1, lastSeq: 0 });
    sendEvent(phone.ws, 2, examples.appEvents["bot.updated"]);
    expect(phone.frames).toEqual([]);
  });
});

describe("a request that is running when its socket is dropped", () => {
  const ctx = {} as RpcContext;

  test("its reply is not sent", async () => {
    const phone = fakeSocket();
    let finish: (value: unknown) => void = () => {};
    const slow = new Map<RpcMethod, Handler<RpcMethod>>([
      ["data.paths", (() => new Promise((resolve) => (finish = resolve))) as never],
    ]);
    const frame = JSON.stringify({ t: "req", id: 1, m: "data.paths", p: {} });
    const running = handleFrame(phone.ws, frame, slow, ctx, silentLogger);
    // Revoked while the handler waits.
    phone.ws.data.gone = true;
    finish({ paths: [] });
    await running;
    expect(phone.frames).toEqual([]);
  });

  test("the same request on a live socket gets its reply", async () => {
    const phone = fakeSocket();
    const quick = new Map<RpcMethod, Handler<RpcMethod>>([
      ["data.paths", (() => ({ paths: [] })) as never],
    ]);
    const frame = JSON.stringify({ t: "req", id: 1, m: "data.paths", p: {} });
    await handleFrame(phone.ws, frame, quick, ctx, silentLogger);
    expect(phone.frames).toEqual([{ t: "res", id: 1, ok: true, r: { paths: [] } }]);
  });
});
