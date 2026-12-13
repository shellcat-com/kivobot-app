import { z } from "zod";
import { ErrorCodeSchema } from "./enums";
import { AppEventSchema, LiveEventSchema } from "./events";

// The frames on the one WebSocket at /ws (master plan 6.2). Every frame is one JSON object.

/** The `protocol` number in the hello frame. If the web app sees another number, it reloads. */
export const PROTOCOL_VERSION = 1;

/** What a failed request carries. */
export const RpcErrorSchema = z.object({
  code: ErrorCodeSchema,
  message: z.string(),
});
export type RpcError = z.infer<typeof RpcErrorSchema>;

/** Client to server: a request. `m` is the method name and `p` its params. */
export const RequestFrameSchema = z.object({
  t: z.literal("req"),
  id: z.number().int().nonnegative(),
  m: z.string().min(1),
  p: z.unknown(),
});
export type RequestFrame = z.infer<typeof RequestFrameSchema>;

export const ClientFrameSchema = RequestFrameSchema;
export type ClientFrame = z.infer<typeof ClientFrameSchema>;

/** Server to client, first frame on every connection. */
export const HelloFrameSchema = z.object({
  t: z.literal("hello"),
  protocol: z.literal(PROTOCOL_VERSION),
  lastSeq: z.number().int().nonnegative(),
});
export type HelloFrame = z.infer<typeof HelloFrameSchema>;

export const ResponseOkFrameSchema = z.object({
  t: z.literal("res"),
  id: z.number().int().nonnegative(),
  ok: z.literal(true),
  r: z.unknown(),
});
export type ResponseOkFrame = z.infer<typeof ResponseOkFrameSchema>;

export const ResponseErrorFrameSchema = z.object({
  t: z.literal("res"),
  id: z.number().int().nonnegative(),
  ok: z.literal(false),
  e: RpcErrorSchema,
});
export type ResponseErrorFrame = z.infer<typeof ResponseErrorFrameSchema>;

/** A stored, ordered event. A client applies these in `seq` order and ignores any it has seen. */
export const EventFrameSchema = z.object({
  t: z.literal("evt"),
  seq: z.number().int().positive(),
  e: AppEventSchema,
});
export type EventFrame = z.infer<typeof EventFrameSchema>;

/** An event that is not stored, such as streaming text. */
export const LiveFrameSchema = z.object({
  t: z.literal("live"),
  e: LiveEventSchema,
});
export type LiveFrame = z.infer<typeof LiveFrameSchema>;

export const ServerFrameSchema = z.union([
  HelloFrameSchema,
  ResponseOkFrameSchema,
  ResponseErrorFrameSchema,
  EventFrameSchema,
  LiveFrameSchema,
]);
export type ServerFrame = z.infer<typeof ServerFrameSchema>;
