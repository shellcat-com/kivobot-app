import { writeFileSync } from "node:fs";
import { deflateSync } from "node:zlib";
import { SNAPSHOT_OUTCOMES, type SnapshotOutcome } from "@kivobot/contracts";
import type { SnapshotPorts } from "./snapshot";

// A stand-in for screencapture in dev mode (T37), for browser tests: no test may capture the
// screen. KIVOBOT_FAKE_SNAPSHOT lists outcomes, used in order, the last one repeating:
// `needs_permission,captured` says the permission is missing once, then captures a drawn
// picture. It runs only with KIVOBOT_DEV=1 and never starts a process.

export function fakeSnapshotPortsFromEnv(
  env: Record<string, string | undefined>,
): SnapshotPorts | null {
  const raw = env.KIVOBOT_FAKE_SNAPSHOT;
  if (!raw) return null;
  const plan = raw
    .split(",")
    .map((s) => s.trim())
    .filter((s): s is SnapshotOutcome => (SNAPSHOT_OUTCOMES as readonly string[]).includes(s));
  if (plan.length === 0) return null;
  let step = 0;
  let current: SnapshotOutcome = plan[0] ?? "cancelled";
  const next = () => {
    current = plan[Math.min(step, plan.length - 1)] ?? "cancelled";
    step++;
    return current;
  };
  return {
    platform: "darwin",
    // Each capture reads the next outcome here, the first thing the snapshotter asks.
    hasScreenAccess: () => next() !== "needs_permission",
    requestScreenAccess: () => {},
    async run(argv) {
      const file = argv.at(-1);
      if (current === "captured" && file) writeFileSync(file, drawnPng(480, 300));
      return {
        code: current === "captured" ? 0 : 1,
        stderr: "",
        timedOut: current === "timed_out",
      };
    },
    now: () => new Date(),
  };
}

/** A small PNG: a paper-coloured window with a title bar and three rows. */
export function drawnPng(width: number, height: number): Buffer {
  const rows: Buffer[] = [];
  for (let y = 0; y < height; y++) {
    const row = Buffer.alloc(1 + width * 3);
    for (let x = 0; x < width; x++) {
      let rgb = [246, 241, 232];
      const line = Math.floor((y - 70) / 60);
      if (y < 36) rgb = [52, 92, 120];
      else if (y >= 70 && (y - 70) % 60 < 18 && line < 4 && x > 30 && x < width - 30 - line * 60) {
        rgb = [214, 204, 188];
      }
      row.set(rgb, 1 + x * 3);
    }
    rows.push(row);
  }
  const chunk = (type: string, data: Buffer) => {
    const len = Buffer.alloc(4);
    len.writeUInt32BE(data.length);
    const body = Buffer.concat([Buffer.from(type, "ascii"), data]);
    const crc = Buffer.alloc(4);
    crc.writeUInt32BE(Bun.hash.crc32(body) >>> 0);
    return Buffer.concat([len, body, crc]);
  };
  const header = Buffer.alloc(13);
  header.writeUInt32BE(width, 0);
  header.writeUInt32BE(height, 4);
  header.set([8, 2, 0, 0, 0], 8);
  return Buffer.concat([
    Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
    chunk("IHDR", header),
    chunk("IDAT", deflateSync(Buffer.concat(rows))),
    chunk("IEND", Buffer.alloc(0)),
  ]);
}
