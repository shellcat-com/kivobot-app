// Writes an executable `claude` into a temporary folder that runs fake-claude.ts with Bun.

import { chmodSync, existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

export interface FakeBinary {
  dir: string;
  path: string;
  /** The file fake-claude.ts writes its records to. */
  out: string;
  /** The records written so far. */
  records(): Array<Record<string, unknown>>;
  remove(): void;
}

export function makeFakeBinary(): FakeBinary {
  const dir = mkdtempSync(join(tmpdir(), "kivo-fake-claude-"));
  const path = join(dir, "claude");
  const script = join(import.meta.dir, "fake-claude.ts");
  writeFileSync(path, `#!/bin/sh\nexec "${process.execPath}" "${script}" "$@"\n`);
  chmodSync(path, 0o755);
  const out = join(dir, "records.jsonl");
  return {
    dir,
    path,
    out,
    records() {
      if (!existsSync(out)) return [];
      return readFileSync(out, "utf8")
        .split("\n")
        .filter(Boolean)
        .map((line: string) => JSON.parse(line));
    },
    remove() {
      rmSync(dir, { recursive: true, force: true });
    },
  };
}
