import { describe, expect, test } from "bun:test";
import {
  METHOD_NOT_FOUND,
  RpcClient,
  type RpcClientOptions,
  RpcClosedError,
  type RpcMessage,
  RpcRequestError,
  RpcTimeoutError,
} from "./rpc";

/** The error a promise rejects with. Fails the test when it resolves. */
async function failure(promise: Promise<unknown>): Promise<RpcRequestError & RpcTimeoutError> {
  try {
    await promise;
  } catch (error) {
    return error as RpcRequestError & RpcTimeoutError;
  }
  throw new Error("expected the promise to reject");
}

function client(options: Partial<RpcClientOptions> = {}) {
  const written: RpcMessage[] = [];
  const notifications: Array<[string, unknown]> = [];
  const bad: string[] = [];
  const rpc = new RpcClient({
    write: (line) => written.push(JSON.parse(line)),
    onNotification: (method, params) => notifications.push([method, params]),
    onBadLine: (line) => bad.push(line),
    ...options,
  });
  return { rpc, written, notifications, bad };
}

describe("RpcClient", () => {
  test("sends a request without a jsonrpc field and resolves with its result", async () => {
    const { rpc, written } = client();
    const answer = rpc.request("model/list", {});
    expect(written).toEqual([{ id: 1, method: "model/list", params: {} }]);
    rpc.handleLine('{"id":1,"result":{"data":[]}}');
    expect(await answer).toEqual({ data: [] });
  });

  test("rejects with the server's error", async () => {
    const { rpc } = client();
    const answer = rpc.request("thread/start", {});
    rpc.handleLine('{"id":1,"error":{"code":-32600,"message":"bad"}}');
    const error = await failure(answer);
    expect(error).toBeInstanceOf(RpcRequestError);
    expect(error.rpcError).toEqual({ code: -32600, message: "bad" });
  });

  test("each request has its own time limit", async () => {
    const { rpc } = client({ timeoutMs: 10_000 });
    const quick = failure(rpc.request("a", {}, 20));
    const slow = rpc.request("b", {});
    const error = await quick;
    expect(error).toBeInstanceOf(RpcTimeoutError);
    expect(error.method).toBe("a");
    // The other request is still open and still answered.
    rpc.handleLine('{"id":2,"result":"ok"}');
    expect(await slow).toBe("ok");
  });

  test("survives a partial line: a message cut across chunks is read once it is whole", async () => {
    const { rpc, notifications } = client();
    const answer = rpc.request("initialize", {});
    rpc.feed('{"id":1,"res');
    rpc.feed('ult":{"userAgent":"x"}}\n{"method":"turn/');
    expect(notifications).toEqual([]);
    rpc.feed('started","params":{"threadId":"t"}}\n');
    expect(await answer).toEqual({ userAgent: "x" });
    expect(notifications).toEqual([["turn/started", { threadId: "t" }]]);
  });

  test("reads a last line that has no newline when the input ends", () => {
    const { rpc, notifications } = client();
    rpc.feed('{"method":"a"}\n{"method":"b"}');
    expect(notifications.map(([m]) => m)).toEqual(["a"]);
    rpc.endInput();
    expect(notifications.map(([m]) => m)).toEqual(["a", "b"]);
  });

  test("passes an unknown notification on and keeps going", async () => {
    const { rpc, notifications } = client();
    rpc.handleLine('{"method":"something/new","params":{"x":1}}');
    const answer = rpc.request("a", {});
    rpc.handleLine('{"id":1,"result":1}');
    expect(await answer).toBe(1);
    expect(notifications).toEqual([["something/new", { x: 1 }]]);
  });

  test("answers a server request it does not know with an error and keeps going", async () => {
    const { rpc, written, notifications } = client({
      onServerRequest: (_id, method) => {
        if (method === "known") return { result: { ok: true } };
        return { error: { code: METHOD_NOT_FOUND, message: `no ${method}` } };
      },
    });
    rpc.handleLine('{"id":"s1","method":"item/tool/call","params":{}}');
    rpc.handleLine('{"id":"s2","method":"known","params":{}}');
    rpc.handleLine('{"method":"after"}');
    expect(written).toEqual([
      { id: "s1", error: { code: METHOD_NOT_FOUND, message: "no item/tool/call" } },
      { id: "s2", result: { ok: true } },
    ]);
    expect(notifications).toEqual([["after", undefined]]);
  });

  test("without a handler every server request gets method-not-found", () => {
    const written: RpcMessage[] = [];
    const rpc = new RpcClient({ write: (line) => written.push(JSON.parse(line)) });
    rpc.handleLine('{"id":7,"method":"attestation/generate","params":{}}');
    expect(written[0]?.id).toBe(7);
    expect(written[0]?.error?.code).toBe(METHOD_NOT_FOUND);
  });

  test("a handler that throws is answered with an error", () => {
    const { rpc, written } = client({
      onServerRequest: () => {
        throw new Error("oops");
      },
    });
    rpc.handleLine('{"id":3,"method":"x"}');
    expect(written).toEqual([{ id: 3, error: { code: -32603, message: "oops" } }]);
  });

  test("a handler can answer later with respond", () => {
    const { rpc, written } = client({ onServerRequest: () => undefined });
    rpc.handleLine('{"id":0,"method":"item/commandExecution/requestApproval","params":{}}');
    expect(written).toEqual([]);
    rpc.respond(0, { result: { decision: "accept" } });
    expect(written).toEqual([{ id: 0, result: { decision: "accept" } }]);
  });

  test("skips lines that are not JSON objects and reports them", async () => {
    const { rpc, bad } = client();
    rpc.handleLine("not json");
    rpc.handleLine("[1,2]");
    rpc.handleLine("");
    const answer = rpc.request("a", {});
    rpc.handleLine('{"id":1,"result":true}');
    expect(await answer).toBe(true);
    expect(bad).toEqual(["not json", "[1,2]"]);
  });

  test("a response to no open request is ignored", () => {
    const { rpc, notifications } = client();
    rpc.handleLine('{"id":99,"result":1}');
    expect(notifications).toEqual([]);
  });

  test("close rejects open requests, and later requests fail at once", async () => {
    const { rpc } = client();
    const open = failure(rpc.request("turn/start", {}));
    rpc.close("codex exited");
    const error = await open;
    expect(error).toBeInstanceOf(RpcClosedError);
    expect(error.message).toBe("turn/start: codex exited");
    expect(await rpc.request("x", {}).catch((e) => e)).toBeInstanceOf(RpcClosedError);
  });

  test("onMessage sees every message in both directions", () => {
    const seen: Array<[string, unknown]> = [];
    const { rpc } = client({ onMessage: (dir, msg) => seen.push([dir, msg]) });
    void rpc.request("a", { n: 1 });
    rpc.handleLine('{"id":1,"result":2}');
    expect(seen).toEqual([
      ["out", { id: 1, method: "a", params: { n: 1 } }],
      ["in", { id: 1, result: 2 }],
    ]);
  });
});
