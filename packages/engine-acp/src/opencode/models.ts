// OpenCode's model list, read from `opencode models` each time (master plan 4.4). The free
// catalogue changes from one hour to the next, so the list is never written down here. Only
// the preferred default is named, and it is used only while OpenCode still lists it.
// `opencode models --verbose` is not used: it prints each provider's options and headers,
// which can hold the user's keys.

import type { BillingKind, ModelInfo, ModelTag } from "@kivobot/contracts";
import { runShort } from "../run";

/** Providers that run on this Mac. */
const LOCAL_PROVIDERS = new Set(["ollama", "lmstudio", "lm-studio", "llama.cpp", "llamacpp"]);

/** The free model KivoBot picks first when the bot names none, if OpenCode still lists it. */
export const PREFERRED_FREE_MODELS = ["opencode/deepseek-v4.1-flash-free"] as const;

export function isFreeModel(id: string): boolean {
  if (!id.startsWith("opencode/")) return false;
  return id.endsWith("-free") || id === "opencode/big-pickle";
}

export function isLocalModel(id: string): boolean {
  const provider = id.split("/", 1)[0] ?? "";
  return LOCAL_PROVIDERS.has(provider.toLowerCase());
}

export function modelTags(id: string): ModelTag[] {
  if (isFreeModel(id)) return ["free", "experimental"];
  if (isLocalModel(id)) return ["local"];
  return [];
}

/** "opencode/deepseek-v4.1-flash-free" to "Deepseek V4.1 Flash Free". */
export function modelLabel(id: string): string {
  const name = id.includes("/") ? id.slice(id.indexOf("/") + 1) : id;
  const words = name.split(/[-_]/).filter(Boolean);
  if (words.length === 0) return id;
  return words.map((w) => w.charAt(0).toUpperCase() + w.slice(1)).join(" ");
}

/** Reads the ids in the output of `opencode models`, one `provider/model` per line. */
export function parseModelIds(stdout: string): string[] {
  const ids: string[] = [];
  const seen = new Set<string>();
  for (const raw of stdout.split("\n")) {
    const line = raw.trim();
    if (!/^[A-Za-z0-9._-]+\/\S+$/.test(line) || seen.has(line)) continue;
    seen.add(line);
    ids.push(line);
  }
  return ids;
}

/** The default: the first preferred free model listed, else the first free one, else none. */
export function defaultModelId(ids: readonly string[]): string | null {
  for (const id of PREFERRED_FREE_MODELS) if (ids.includes(id)) return id;
  return ids.find(isFreeModel) ?? null;
}

export function toModelInfos(ids: readonly string[]): ModelInfo[] {
  const fallback = defaultModelId(ids);
  return ids.map((id) => ({
    id,
    label: modelLabel(id),
    // `opencode models` does not list the effort levels. A session lists them in its
    // `effort` config option.
    efforts: [],
    defaultEffort: null,
    isDefault: id === fallback,
    tags: modelTags(id),
    note: null,
    favorite: false,
    hidden: false,
  }));
}

/** The billing label for a whole connection, from the models it can use. */
export function billingFor(ids: readonly string[]): BillingKind {
  if (ids.length === 0) return "unknown";
  if (ids.every(isLocalModel)) return "local";
  if (ids.every((id) => isFreeModel(id) || isLocalModel(id))) return "free";
  return "unknown";
}

export async function readModelIds(input: {
  binaryPath: string;
  env: Record<string, string>;
  timeoutMs: number;
}): Promise<string[] | null> {
  const out = await runShort([input.binaryPath, "models"], input.env, input.timeoutMs).catch(
    () => null,
  );
  if (out?.code !== 0) return null;
  return parseModelIds(out.stdout);
}

export async function listOpenCodeModels(input: {
  binaryPath: string;
  env: Record<string, string>;
  timeoutMs: number;
}): Promise<ModelInfo[]> {
  const ids = await readModelIds(input);
  return ids ? toModelInfos(ids) : [];
}
