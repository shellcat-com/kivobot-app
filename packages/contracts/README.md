# @kivobot/contracts

The types every part of KivoBot shares: entities, RPC methods, events, wire frames, and error codes. They come from master plan section 6.

**This package is frozen. Only the lead changes it.** If your task needs a field or a method that is not here, say so in your handoff and stop. Do not add it yourself, and do not work around it with a private type.

## How to use it

```ts
import {
  BotSchema,
  type Bot,
  rpcMethods,
  type RpcParams,
  type RpcResult,
} from "@kivobot/contracts";

const bot: Bot = BotSchema.parse(value);

const { params, result } = rpcMethods["chat.send"];
const input = params.parse(frame.p); // RpcParams<"chat.send">
type Output = RpcResult<"chat.send">; // { item, run }
```

Valid example objects for tests and fixtures:

```ts
import { examples } from "@kivobot/contracts/examples";
examples.bot;
examples.run;
examples.items.tool_call;
examples.appEvents["run.updated"];
```

## Conventions

- One schema for each type, named `<Type>Schema`, and a type of the same name: `BotSchema` and `Bot`.
- Type names and field names are the ones in master plan 6.1. Do not rename them in your own code.
- An id is a string (`IdSchema`). The app makes ULIDs. Template ids, app ids, and preset ids are plain words such as `developer` or `notion`.
- A time is an ISO 8601 string in UTC (`IsoTimeSchema`), as `new Date().toISOString()` writes it. The database stores integer milliseconds. Convert at the store.
- A field that can be empty is `null`, never left out. Only RPC params have optional fields.
- Every closed set of names is a `const` array and a schema: `AVATAR_SHAPES` and `AvatarShapeSchema`, `NOTE_KINDS` and `NoteKindSchema`, `ERROR_CODES` and `ErrorCodeSchema`. Use the array to list the values.
- `Item` is a union on `kind`. Every item also has `id`, `botId`, `runId`, `sessionId`, `createdAt`, `updatedAt`, and `fromHelper`.
- `AppEvent` and `LiveEvent` are unions on `type`. An app event is stored and has a `seq`. A live event is not stored.
- Limits and ranges are in `LIMITS`, `SETTINGS_LIMITS`, and `APPEARANCE_LIMITS`. Read them. Do not copy the numbers.
- Starting values are in `DEFAULT_APPEARANCE` and `defaultSettings()`.

## RPC

`rpcMethods` has one entry for each method in the table of master plan 6.2, with `params` and `result`.

- Params are always an object. A method with no params takes `{}`.
- A result that is one entity is that entity: `bots.create` returns a `Bot`.
- A list is wrapped in an object with a plural key: `{ bots }`, `{ rules }`, `{ models }`, `{ runs }`.
- A method that only confirms returns `{ ok: true }`.
- A partial update names the id and only the fields that change. `null` clears a field that can be empty.
- A failed request carries `{ code, message }` with a code from `ERROR_CODES`.

`isRpcMethod(name)` tells you whether a string is a method. `RPC_METHODS` lists them.

## Frames

The WebSocket carries the frames in `frames.ts`: a `req` from the client, and `hello`, `res`, `evt`, and `live` from the server. `PROTOCOL_VERSION` is 1.

## Tests

`bun test packages/contracts`. Every exported schema has at least one example that parses and one that is rejected. A test fails when a schema is exported without a case, and when the method list differs from the master plan.
