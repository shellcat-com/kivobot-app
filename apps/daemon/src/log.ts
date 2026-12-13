import { appendFileSync, mkdirSync } from "node:fs";
import { join } from "node:path";
import type { LogFields, Logger } from "@kivobot/core/ports";

// JSONL logs in <data>/logs. A line holds an event name, ids, timings, and errors, never
// message text or tool content (master plan 7.5). Known key shapes are masked anyway.

const KEY_PATTERNS = [
  /sk-[A-Za-z0-9_-]{16,}/g,
  /(?:ghp|gho|ghs|github_pat)_[A-Za-z0-9_]{16,}/g,
  /xox[abpr]-[A-Za-z0-9-]{10,}/g,
  /Bearer\s+[A-Za-z0-9._~+/=-]{16,}/g,
];

export function maskSecrets(text: string): string {
  let out = text;
  for (const pattern of KEY_PATTERNS) out = out.replace(pattern, "[masked]");
  return out;
}

export function createLogger(dataDir: string, options: { echo?: boolean } = {}): Logger {
  const dir = join(dataDir, "logs");
  mkdirSync(dir, { recursive: true });
  const write = (level: string, event: string, fields: LogFields = {}) => {
    const at = new Date();
    const line = maskSecrets(JSON.stringify({ at: at.toISOString(), level, event, ...fields }));
    try {
      appendFileSync(join(dir, `kivobot-${at.toISOString().slice(0, 10)}.jsonl`), `${line}\n`);
    } catch {
      // A full disk must not stop the daemon.
    }
    if (options.echo && level !== "info") console.error(line);
  };
  return {
    info: (event, fields) => write("info", event, fields),
    warn: (event, fields) => write("warn", event, fields),
    error: (event, fields) => write("error", event, fields),
  };
}
