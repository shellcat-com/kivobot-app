// Finds an ACP agent, reads its version and whether it can run. Makes no model request.
//
// OpenCode: the version, then `opencode models`. Free models need no key, so a list with
// models in it means "connected". Billing comes from what the list holds.
// Other presets: the version, then ACP `initialize` and `session/new` in an empty folder.
// An "authentication required" answer means "needs sign-in" (master plan 4.4).

import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { EngineCapabilities } from "@kivobot/contracts";
import type { ProbeResult, ProbeTarget, SessionContext } from "@kivobot/engine-kit";
import { ForeignMcpCache } from "./opencode/mcp-check";
import { billingFor, readModelIds } from "./opencode/models";
import { type AcpPreset, presetFor } from "./presets";
import { findBinary, parseVersion, runShort } from "./run";
import { AcpStartError, openAcpSession } from "./session";

export const OPENCODE_CAPABILITIES: EngineCapabilities = {
  resume: true,
  approvals: true,
  questions: false,
  interrupt: true,
  modelList: "dynamic",
  effort: true,
  mcp: "http",
  images: false,
  usage: true,
  sandbox: false,
};

/** For presets nobody has run yet: only what ACP itself promises. */
export const ACP_CAPABILITIES: EngineCapabilities = {
  resume: true,
  approvals: true,
  questions: false,
  interrupt: true,
  modelList: "dynamic",
  effort: false,
  mcp: "both",
  images: false,
  usage: true,
  sandbox: false,
};

export function capabilitiesFor(preset: AcpPreset): EngineCapabilities {
  return preset.id === "opencode" ? OPENCODE_CAPABILITIES : ACP_CAPABILITIES;
}

export async function probe(target: ProbeTarget): Promise<ProbeResult> {
  const preset = presetFor(target.preset);
  const base: ProbeResult = {
    label: preset.label,
    binaryPath: null,
    version: null,
    state: "not_installed",
    signInMethod: null,
    planLabel: null,
    billing: "unknown",
    capabilities: capabilitiesFor(preset),
    error: null,
  };
  let binaryPath: string | null;
  try {
    // A custom agent has no command to look for: only the path the user gave.
    binaryPath =
      preset.command === "" && !target.binaryPathOverride
        ? null
        : findBinary(preset.command, target.binaryPathOverride, target.path);
  } catch {
    binaryPath = null;
  }
  if (!binaryPath) return base;
  const env = { ...target.env, PATH: target.path };
  const found = { ...base, binaryPath };

  let version: string | null = null;
  if (preset.versionArgs) {
    const versionOut = await runShort(
      [binaryPath, ...preset.versionArgs],
      env,
      target.timeoutMs,
    ).catch(() => null);
    if (versionOut?.code !== 0) {
      return { ...found, state: "error", error: `${preset.label} did not report its version.` };
    }
    version = parseVersion(versionOut.stdout);
  }
  const withVersion = { ...found, version };

  if (preset.acpSupport) {
    const help = await runShort(
      [binaryPath, ...preset.acpSupport.helpArgs],
      env,
      Math.min(target.timeoutMs, 8_000),
    ).catch(() => null);
    const text = help ? `${help.stdout}\n${help.stderr}` : "";
    if (!preset.acpSupport.mustMatch.test(text)) {
      const which = version ? `${preset.label} ${version}` : `This ${preset.label}`;
      return {
        ...withVersion,
        state: "error",
        error: `${which} has no ACP mode yet, so KivoBot cannot use it. Update it, then press Check again.`,
      };
    }
  }

  if (preset.id === "opencode") {
    const ids = await readModelIds({ binaryPath, env, timeoutMs: target.timeoutMs });
    if (ids === null) {
      return { ...withVersion, state: "error", error: "Could not read the OpenCode model list." };
    }
    if (ids.length === 0) return { ...withVersion, state: "needs_sign_in" };
    return { ...withVersion, state: "connected", billing: billingFor(ids) };
  }
  return { ...withVersion, ...(await handshake(preset, binaryPath, env, target)) };
}

/** Opens and closes an ACP session in an empty folder, with no KivoBot server. */
async function handshake(
  preset: AcpPreset,
  binaryPath: string,
  env: Record<string, string>,
  target: ProbeTarget,
): Promise<Pick<ProbeResult, "state" | "error">> {
  const timeoutMs = target.timeoutMs;
  const cwd = mkdtempSync(join(tmpdir(), "kivo-acp-probe-"));
  const ctx: SessionContext = {
    botId: "probe",
    cwd,
    resumeId: null,
    binaryPath,
    model: null,
    effort: null,
    mode: "read_only",
    instructions: "",
    loadProjectInstructions: false,
    mcp: { url: "", token: "", bridgeCommand: [] },
    env,
    launchArgs: target.launchArgs ?? [],
    launchCwd: target.launchCwd ?? null,
    onExit: () => {},
  };
  try {
    const session = await openAcpSession({
      ctx,
      preset,
      binaryPath,
      foreignMcp: new ForeignMcpCache(),
      startTimeoutMs: timeoutMs,
    });
    await session.dispose();
    return { state: "connected", error: null };
  } catch (error) {
    if (error instanceof AcpStartError && error.code === "needs_sign_in") {
      return { state: "needs_sign_in", error: null };
    }
    const message = error instanceof Error ? error.message : String(error);
    return { state: "error", error: message };
  } finally {
    rmSync(cwd, { recursive: true, force: true });
  }
}
