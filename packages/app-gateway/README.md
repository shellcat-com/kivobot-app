# @kivobot/app-gateway

KivoBot as a client of other MCP servers (master plan 4.17 and 7.7). It connects apps, keeps each sign-in in the Keychain, lists each app's tools with a level, and calls them. It adds nothing that bots can call. T20 builds the bot tools on top of `AppGateway`.

## What it exports

| Name              | What it is                                                                                                                                                                                                                                                                                     |
| ----------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `AppGateway`      | One per daemon. `list()`, `get(appId)`, `connect(appId, { token? })`, `finishSignIn(params)`, `disconnect(appId)`, `addCustom(input)`, `removeCustom(appId)`, `tools(appId)`, `setToolLevel(appId, tool, level)`, `call(appId, tool, args)`, `registerProvider(provider)`, `start()`, `stop()` |
| `AppProvider`     | `{ id, listTools(), callTool(name, args), status() }`, plus optional `onToolsChanged` and `close`. This Mac apps (T21) implement it and call `registerProvider`. The gateway calls `close` on Disconnect and on stop, then uses the provider again on its next use                             |
| `SecretStore`     | `get`, `set`, `delete`. `keychainSecretStore()` uses `Bun.secrets`. `memorySecretStore()` is for tests                                                                                                                                                                                         |
| `CATALOG`         | The apps of 4.17 as data, from `@kivobot/app-gateway/catalog`. That file imports nothing that runs                                                                                                                                                                                             |
| `AppGatewayError` | Every failure, with a `code` and a plain message that never holds a token, a tool's arguments, or its result                                                                                                                                                                                   |

In the daemon, `appsOf(runtime)` in `apps/daemon/src/rpc/apps.ts` returns the gateway.

## How an app connects

- **Online app with a sign-in page.** `connect` asks the server without a token. The 401 answer points to the server's resource metadata, then its sign-in server. KivoBot registers itself (dynamic registration, or the client file when `settings.oauthClientFileUrl` is set), and builds the sign-in page with PKCE S256, `resource`, and a `state` value it makes itself. The sign-in server must advertise S256, or KivoBot stops. `connect` returns the page for the UI to open and listens on `http://127.0.0.1:<random port>/callback`. The callback is refused unless its `state` matches. A sign-in waits 10 minutes.
- **Token app (GitHub).** `connect(appId, { token })`. Later Connects reuse the stored token.
- **Custom web address.** HTTPS, or plain HTTP on 127.0.0.1, localhost, or ::1. With a token, or with a sign-in if the server asks for one. An address with a credential in it (a user name, a password, or a query name such as `token`, `key`, `secret`, `password`, or `auth`) is refused: the token field holds it. `removeCustom` deletes the connector, its tool levels, and its secrets.
- **Custom command.** Split into words like a shell would, then started without a shell, in its own process group, with only `PATH`, `HOME`, `USER`, `LOGNAME`, `SHELL`, `TERM`, `TMPDIR`, and `LANG` from KivoBot's environment. Disconnect ends the whole group.
- **This Mac app.** Needs a registered provider. `connect` checks `status()` and lists the tools.

The client is the official MCP client, `@modelcontextprotocol/client` 2.4.0, running inside the daemon. It probes with `server/discover` (2026-07-28) and falls back to `initialize` (2025).

## Addresses

Every request goes through a fetch that checks the address first, after DNS resolution, so a name that later resolves somewhere else is caught (`upstream/address.ts`).

- Catalogue apps, and every sign-in address (discovery, metadata, registration, token, and the sign-in page), must be public HTTPS.
- A custom connector may use a private network address. Plain HTTP and loopback are allowed only when the address is written as 127.0.0.1, localhost, or ::1.
- Link-local addresses (169.254.0.0/16, fe80::/10), cloud metadata addresses, 0.0.0.0, and multicast are always refused.
- A redirect is checked before it is followed.

One gap remains: `fetch` resolves the name again after the check. A name that changes in that moment gets through once.

## States

| `AppInfo.state`   | When                                                                                                                                               |
| ----------------- | -------------------------------------------------------------------------------------------------------------------------------------------------- |
| `not_connected`   | Never connected, disconnected, a cancelled or timed-out sign-in, or a sign-in a restart cut off                                                    |
| `connecting`      | Connect pressed. For a sign-in app, until the browser comes back                                                                                   |
| `connected`       | Signed in. After a restart the link opens on first use: the daemon makes no network call at start                                                  |
| `needs_reconnect` | The server refused the token, or a refresh was refused                                                                                             |
| `error`           | The server cannot be reached (KivoBot retries after 1, 2, 5, 10, 30, 60, 120, and 300 seconds, then waits for the next use), or the connect failed |

Each change is stored in `app_connections` and sent as `app.updated`. A change to the tool list also sends `app.updated`, so the UI reads `apps.tools` again.

## Tokens

- OAuth tokens are refreshed 5 minutes before expiry, or at half-life when the token lives less than 10 minutes. A refused refresh deletes the tokens and sets `needs_reconnect`.
- Tokens and client registrations live in the secret store under `apps/<appId>/token`, `apps/<appId>/oauth-tokens`, and `apps/<appId>/oauth-client`. The row's `meta` holds only public metadata: the sign-in server's address and metadata, and the `resource` value.
- One refresh runs at a time per app. Disconnect and a new sign-in move the app's generation on and wait for a refresh in flight, which then stores nothing.
- The Keychain service is `KivoBot` for the usual data folder and `KivoBot (<data folder>)` for any other, so a dev daemon never touches the real sign-ins.

## What an app sends back

A server could echo a token back. Each app has a filter that knows its secrets: the pasted token, the access and refresh tokens, and the client secret. Tool names, titles, descriptions, and schemas, results, and error text are cleaned with it before anything is stored, logged, or returned. A secret becomes `[redacted]`. A tool whose name holds a secret is left out.

## Tool levels

The effect comes from the server's hints: `readOnlyHint: true` reads, `readOnlyHint: false` or `destructiveHint: true` changes, and no hint is unknown. A read starts at Always allow, anything else at Ask first. A level the user chose stays when the list changes. A tool a provider marks `alwaysAsk` (sending mail or a message) can never be set to Always allow. `call` refuses a Blocked tool. Ask first is the caller's job.

## Testing

`@kivobot/app-gateway/testing` has `fakeProvider`, `memorySecretStore`, `startFakeMcpServer({ era: "modern" | "legacy", auth?, echoAuth? })`, `startFakeAuthServer()`, and `FAKE_STDIO_SERVER`. Every fake runs on 127.0.0.1, so tests pass `addresses: { testLoopback: true }`. The daemon never sets it. The live Keychain check runs with `KIVO_LIVE_KEYCHAIN=1 bun test packages/app-gateway/src/units.test.ts`. It writes and deletes one item under the service `KivoBot tests`.
