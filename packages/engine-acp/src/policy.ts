// What the adapter does with a `session/request_permission` (master plan 4.6).
//
// OpenCode applies the mode itself, through the permission block in its config. A request it
// still sends is one the mode says to ask about, so it becomes a card.
// Any other ACP agent gets the mode rules from the `acp` column of modes.ts: Read only rejects
// edit and execute kinds, Auto edit allows edit kinds for paths inside the bot's folder, Full
// auto allows everything, and every other request becomes a card.
// KivoBot's own tools never raise a card (4.7). An MCP tool from any other server is refused.

import { realpathSync } from "node:fs";
import { basename, dirname, isAbsolute, join, relative, resolve } from "node:path";
import type { PermissionMode } from "@kivobot/contracts";
import { ACP_EDIT_KINDS, ACP_EXECUTE_KINDS, type AcpAnswer, modeFor } from "@kivobot/engine-kit";

export type PermissionDecision = "allow" | "reject" | "card";

export interface PermissionCall {
  /** The ACP tool kind, such as "edit" or "execute". */
  kind: string | null;
  /** The tool's title or name, as the agent sent it. */
  title: string | null;
  /** Every path the call touches, from `locations` and the raw input. */
  paths: string[];
  /** True when a path-like field could not be read as a local path. Never allowed without a card. */
  unresolvedPaths: boolean;
}

export interface PolicyInput {
  mode: PermissionMode;
  /** True for a preset whose own config applies the mode (OpenCode). */
  agentAppliesMode: boolean;
  /** The bot's folder. */
  cwd: string;
  call: PermissionCall;
  /** Names of KivoBot's own tools as the agent shows them, such as `kivobot_`. */
  ownToolPrefixes: readonly string[];
  /** MCP server names known to be foreign in this session. */
  foreignToolPrefixes: readonly string[];
}

export function decidePermission(input: PolicyInput): PermissionDecision {
  const title = input.call.title ?? "";
  if (input.ownToolPrefixes.some((p) => title.startsWith(p))) return "allow";
  if (input.foreignToolPrefixes.some((p) => title.startsWith(p))) return "reject";
  if (input.agentAppliesMode) return "card";
  const row = modeFor("acp", input.mode);
  const kind = input.call.kind ?? "other";
  let answer: AcpAnswer;
  if ((ACP_EDIT_KINDS as readonly string[]).includes(kind)) answer = row.edit;
  else if ((ACP_EXECUTE_KINDS as readonly string[]).includes(kind)) answer = row.execute;
  else answer = row.other;
  switch (answer) {
    case "allow":
      return "allow";
    case "reject":
      return "reject";
    case "card":
      return "card";
    case "allow_inside_workspace":
      return !input.call.unresolvedPaths && allInside(input.call.paths, input.cwd)
        ? "allow"
        : "card";
  }
}

/**
 * True when there is at least one path and every one is inside `cwd`. Symbolic links are
 * followed as far as the path exists, so a link inside the folder that points out of it
 * does not count as inside.
 */
export function allInside(paths: readonly string[], cwd: string): boolean {
  if (paths.length === 0) return false;
  const root = realPath(resolve(cwd));
  return paths.every((path) => {
    const full = realPath(resolve(cwd, path));
    const rel = relative(root, full);
    return rel === "" || (!rel.startsWith("..") && !isAbsolute(rel));
  });
}

/** The real path of the longest part of `path` that exists, with the rest added back. */
function realPath(path: string): string {
  let head = path;
  const rest: string[] = [];
  for (;;) {
    try {
      return join(realpathSync(head), ...rest.reverse());
    } catch {
      const parent = dirname(head);
      if (parent === head) return path;
      rest.push(basename(head));
      head = parent;
    }
  }
}
