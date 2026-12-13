#!/usr/bin/env bun
// The stdio bridge as a command. An ACP agent starts it as a stdio MCP server:
//   KIVOBOT_MCP_URL=http://127.0.0.1:<port>/mcp KIVOBOT_MCP_TOKEN=<token> bun main.ts
// The adapter passes both variables in the server's `env` in `session/new`.

import { runBridge } from "./bridge";

const url = process.env.KIVOBOT_MCP_URL;
const token = process.env.KIVOBOT_MCP_TOKEN;
if (!url || !token) {
  process.stderr.write("kivobot bridge: KIVOBOT_MCP_URL and KIVOBOT_MCP_TOKEN must be set.\n");
  process.exit(2);
}

await runBridge({
  url,
  token,
  input: Bun.stdin.stream() as unknown as AsyncIterable<Uint8Array>,
  write: (line) => {
    process.stdout.write(line);
  },
});
process.exit(0);
