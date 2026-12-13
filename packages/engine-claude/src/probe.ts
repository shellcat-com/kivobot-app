// Finds the user's Claude Code, reads its version and sign-in state. Makes no model request.
// `claude auth status` prints the account's email and organisation. Only three facts leave
// this file: signed in or not, the sign-in method, and the plan label (master plan 7.2).

import { accessSync, constants } from "node:fs";
import type { BillingKind, EngineCapabilities } from "@kivobot/contracts";
import type { ProbeResult, ProbeTarget } from "@kivobot/engine-kit";
import { spawnEngine } from "@kivobot/engine-kit/process";
import { parseVersion } from "./version";

export const LABEL = "Claude Code";
export const BINARY_NAME = "claude";

export const CAPABILITIES: EngineCapabilities = {
  resume: true,
  approvals: true,
  questions: true,
  interrupt: true,
  modelList: "dynamic",
  effort: true,
  mcp: "http",
  images: true,
  usage: true,
  sandbox: true,
};

/** What KivoBot keeps from `claude auth status`. */
export interface SignInState {
  signedIn: boolean;
  /** "plan", "API key", "cloud provider", or null. */
  method: string | null;
  /** "Pro", "Max", "Team", "Enterprise", or null. */
  planLabel: string | null;
  billing: BillingKind;
}

const PLAN_LABELS: Record<string, string> = {
  pro: "Pro",
  max: "Max",
  team: "Team",
  enterprise: "Enterprise",
};

/**
 * Reads the JSON of `claude auth status`. Every field other than the sign-in flag, the method,
 * and the plan type is dropped here. Returns null when the text is not that JSON.
 */
export function parseAuthStatus(text: string): SignInState | null {
  let raw: unknown;
  try {
    raw = JSON.parse(text);
  } catch {
    return null;
  }
  if (typeof raw !== "object" || raw === null || Array.isArray(raw)) return null;
  const status = raw as Record<string, unknown>;
  if (typeof status.loggedIn !== "boolean") return null;
  const signedIn = status.loggedIn;
  const authMethod = typeof status.authMethod === "string" ? status.authMethod : "";
  const provider = typeof status.apiProvider === "string" ? status.apiProvider : "firstParty";
  let method: string | null = null;
  let billing: BillingKind = "unknown";
  if (signedIn) {
    if (provider !== "firstParty") {
      method = "cloud provider";
      billing = "api_key";
    } else if (authMethod === "claude.ai") {
      method = "plan";
      billing = "plan";
    } else if (/api.?key|console/i.test(authMethod)) {
      method = "API key";
      billing = "api_key";
    }
  }
  const subscription = typeof status.subscriptionType === "string" ? status.subscriptionType : "";
  const planLabel = signedIn && billing === "plan" ? (PLAN_LABELS[subscription] ?? null) : null;
  return { signedIn, method, planLabel, billing };
}

/** The binary to use: the user's choice, else `claude` on their PATH. */
export function findBinary(target: Pick<ProbeTarget, "binaryPathOverride" | "path">) {
  if (target.binaryPathOverride) {
    try {
      accessSync(target.binaryPathOverride, constants.X_OK);
      return target.binaryPathOverride;
    } catch {
      return null;
    }
  }
  return Bun.which(BINARY_NAME, { PATH: target.path }) ?? null;
}

/** Runs a short command and returns its stdout and exit code, or null on timeout. */
export async function runShort(
  argv: string[],
  env: Record<string, string>,
  timeoutMs: number,
): Promise<{ stdout: string; code: number } | null> {
  const p = spawnEngine({ argv, cwd: process.cwd(), env, stdin: "ignore" });
  let timer: ReturnType<typeof setTimeout> | undefined;
  const timeout = new Promise<null>((resolve) => {
    timer = setTimeout(() => resolve(null), timeoutMs);
  });
  const read = (async () => {
    const lines: string[] = [];
    for await (const line of p.lines()) lines.push(line);
    const code = await p.exited;
    return { stdout: lines.join("\n"), code };
  })();
  const result = await Promise.race([read, timeout]);
  clearTimeout(timer);
  if (result === null) await p.kill(500).catch(() => {});
  return result;
}

export async function probe(target: ProbeTarget): Promise<ProbeResult> {
  const base: ProbeResult = {
    label: LABEL,
    binaryPath: null,
    version: null,
    state: "not_installed",
    signInMethod: null,
    planLabel: null,
    billing: "unknown",
    capabilities: CAPABILITIES,
    error: null,
  };
  let binaryPath: string | null;
  try {
    binaryPath = findBinary(target);
  } catch {
    binaryPath = null;
  }
  if (!binaryPath) return base;
  const env = { ...target.env, PATH: target.path };
  const found = { ...base, binaryPath };

  const versionOut = await runShort([binaryPath, "--version"], env, target.timeoutMs).catch(
    () => null,
  );
  if (versionOut?.code !== 0) {
    return { ...found, state: "error", error: "Claude Code did not report its version." };
  }
  const version = parseVersion(versionOut.stdout);

  const authOut = await runShort([binaryPath, "auth", "status"], env, target.timeoutMs).catch(
    () => null,
  );
  const auth = authOut ? parseAuthStatus(authOut.stdout) : null;
  if (!auth) {
    return { ...found, version, state: "error", error: "Could not read the Claude Code sign-in." };
  }
  return {
    ...found,
    version,
    state: auth.signedIn ? "connected" : "needs_sign_in",
    signInMethod: auth.method,
    planLabel: auth.planLabel,
    billing: auth.billing,
  };
}
