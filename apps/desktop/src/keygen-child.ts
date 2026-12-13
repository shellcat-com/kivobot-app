// Run only by generateKey in release-key.ts. Makes one signing key pair with the Tauri CLI,
// called inside this process, so the key's password is never in a command line that `ps`
// shows. The path and the password come through the environment.

import { run } from "@tauri-apps/cli";

const out = process.env.KIVOBOT_KEYGEN_OUT;
if (!out) {
  console.error("keygen-child.ts is run by release-key.ts, not by hand.");
  process.exit(1);
}
await run(
  ["signer", "generate", "--ci", "-p", process.env.KIVOBOT_KEYGEN_PASSWORD ?? "", "-w", out],
  "tauri",
);
