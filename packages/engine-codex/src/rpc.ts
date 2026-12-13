// A small JSON-RPC client for `codex app-server` over newline-delimited stdio.
//
// Codex leaves out the "jsonrpc" field on the wire, and so does this client. It knows four
// kinds of message: a response to one of its requests, a notification, a request from the
// server, and a line it cannot read. Each request has its own time limit.

import { createLineSplitter, type LineSplitter } from "@kivobot/engine-kit/process";
import type { RequestId } from "./generated/RequestId";

export type { RequestId };

export interface RpcError {
  code: number;
  message: string;
  data?: unknown;
}

/** A message as it crosses the wire. */
export type RpcMessage = {
  id?: RequestId;
  method?: string;
  params?: unknown;
  result?: unknown;
  error?: RpcError;
};

/** The reply to a server request: a result, or an error. */
export type ServerReply = { result: unknown } | { error: RpcError };

export class RpcRequestError extends Error {
  constructor(
    readonly method: string,
    readonly rpcError: RpcError,
  ) {
    super(`${method}: ${rpcError.message}`);
    this.name = "RpcRequestError";
  }
}

export class RpcTimeoutError extends Error {
  constructor(
    readonly method: string,
    readonly ms: number,
  ) {
    super(`${method}: no response after ${ms} ms`);
    this.name = "RpcTimeoutError";
  }
}

export class RpcClosedError extends Error {
  constructor(
    readonly method: string,
    reason: string,
  ) {
    super(`${method}: ${reason}`);
    this.name = "RpcClosedError";
  }
}

/** JSON-RPC's "method not found". */
export const METHOD_NOT_FOUND = -32601;

export interface RpcClientOptions {
  /** Writes one line to the server's stdin. The client adds the "\n". */
  write(line: string): void;
  /** A notification from the server. */
  onNotification?(method: string, params: unknown): void;
  /**
   * A request from the server. Return the reply, or undefined to answer later with
   * `respond`. A handler that throws is answered with an error.
   */
  onServerRequest?(
    id: RequestId,
    method: string,
    params: unknown,
  ): ServerReply | undefined | Promise<ServerReply | undefined>;
  /** Every message read or written, for transcripts. Called before it is handled. */
  onMessage?(dir: "in" | "out", msg: RpcMessage): void;
  /** A line that is not a JSON object. */
  onBadLine?(line: string): void;
  /** Default time limit for a request, in milliseconds. Default 60 000. */
  timeoutMs?: number;
}

interface Pending {
  method: string;
  resolve(value: unknown): void;
  reject(error: Error): void;
  timer: ReturnType<typeof setTimeout> | undefined;
}

export class RpcClient {
  private nextId = 1;
  private readonly pending = new Map<RequestId, Pending>();
  private closedReason: string | null = null;
  private readonly splitter: LineSplitter = createLineSplitter();

  constructor(private readonly options: RpcClientOptions) {}

  /** Feeds raw stdout bytes. A line cut across chunks is joined before it is read. */
  feed(chunk: Uint8Array | string): void {
    for (const line of this.splitter.push(chunk)) this.handleLine(line);
  }

  /** Reads what is left after the last chunk. */
  endInput(): void {
    for (const line of this.splitter.end()) this.handleLine(line);
  }

  /** Sends a request and waits for its response. `timeoutMs` 0 waits without limit. */
  request<T = unknown>(method: string, params: unknown, timeoutMs?: number): Promise<T> {
    if (this.closedReason !== null)
      return Promise.reject(new RpcClosedError(method, this.closedReason));
    const id = this.nextId++;
    const limit = timeoutMs ?? this.options.timeoutMs ?? 60_000;
    return new Promise<T>((resolve, reject) => {
      const entry: Pending = {
        method,
        resolve: resolve as (value: unknown) => void,
        reject,
        timer: undefined,
      };
      if (limit > 0) {
        entry.timer = setTimeout(() => {
          this.pending.delete(id);
          reject(new RpcTimeoutError(method, limit));
        }, limit);
      }
      this.pending.set(id, entry);
      try {
        this.send({ id, method, params });
      } catch (error) {
        clearTimeout(entry.timer);
        this.pending.delete(id);
        reject(error instanceof Error ? error : new Error(String(error)));
      }
    });
  }

  notify(method: string, params?: unknown): void {
    this.send(params === undefined ? { method } : { method, params });
  }

  /** Answers a server request that the handler left for later. */
  respond(id: RequestId, reply: ServerReply): void {
    this.send({ id, ...reply });
  }

  /** Feeds one line read from the server's stdout. */
  handleLine(line: string): void {
    if (line.trim() === "") return;
    let msg: unknown;
    try {
      msg = JSON.parse(line);
    } catch {
      this.options.onBadLine?.(line);
      return;
    }
    if (typeof msg !== "object" || msg === null || Array.isArray(msg)) {
      this.options.onBadLine?.(line);
      return;
    }
    this.handleMessage(msg as RpcMessage);
  }

  /** Rejects every open request. Later requests fail at once. */
  close(reason: string): void {
    if (this.closedReason !== null) return;
    this.closedReason = reason;
    for (const [id, entry] of this.pending) {
      clearTimeout(entry.timer);
      this.pending.delete(id);
      entry.reject(new RpcClosedError(entry.method, reason));
    }
  }

  get closed(): boolean {
    return this.closedReason !== null;
  }

  private handleMessage(msg: RpcMessage): void {
    this.options.onMessage?.("in", msg);
    const hasId = msg.id !== undefined && msg.id !== null;
    if (typeof msg.method === "string") {
      if (hasId) this.handleServerRequest(msg.id as RequestId, msg.method, msg.params);
      else this.options.onNotification?.(msg.method, msg.params);
      return;
    }
    if (!hasId) return;
    const entry = this.pending.get(msg.id as RequestId);
    if (!entry) return;
    this.pending.delete(msg.id as RequestId);
    clearTimeout(entry.timer);
    if (msg.error) entry.reject(new RpcRequestError(entry.method, msg.error));
    else entry.resolve(msg.result);
  }

  private handleServerRequest(id: RequestId, method: string, params: unknown): void {
    const handler = this.options.onServerRequest;
    if (!handler) {
      this.respond(id, unknownMethod(method));
      return;
    }
    let reply: ServerReply | undefined | Promise<ServerReply | undefined>;
    try {
      reply = handler(id, method, params);
    } catch (error) {
      this.respond(id, internalError(error));
      return;
    }
    if (reply instanceof Promise) {
      reply.then(
        (value) => {
          if (value) this.respondIfOpen(id, value);
        },
        (error) => this.respondIfOpen(id, internalError(error)),
      );
    } else if (reply) {
      this.respond(id, reply);
    }
  }

  private respondIfOpen(id: RequestId, reply: ServerReply): void {
    if (this.closedReason === null) this.respond(id, reply);
  }

  private send(msg: RpcMessage): void {
    this.options.onMessage?.("out", msg);
    this.options.write(JSON.stringify(msg));
  }
}

/** The reply for a server request this client does not handle. */
export function unknownMethod(method: string): ServerReply {
  return { error: { code: METHOD_NOT_FOUND, message: `KivoBot does not handle ${method}` } };
}

function internalError(error: unknown): ServerReply {
  const message = error instanceof Error ? error.message : String(error);
  return { error: { code: -32603, message } };
}
