// The environment an engine process gets (master plan 4.4, rules 2 and 7).

/** Variables that would switch an engine to per-token billing without the user choosing it. */
export const KEY_VARS = [
  "ANTHROPIC_API_KEY",
  "ANTHROPIC_AUTH_TOKEN",
  "OPENAI_API_KEY",
  "CODEX_API_KEY",
] as const;

export interface StripKeyVarsOptions {
  /** True only for a connection the user set up as an API-key connection. */
  keepKeys?: boolean;
}

/**
 * Returns a copy of `env` without the API-key variables, and without entries whose value is
 * undefined. The input is not changed.
 */
export function stripKeyVars(
  env: Record<string, string | undefined>,
  options: StripKeyVarsOptions = {},
): Record<string, string> {
  const drop = new Set<string>(options.keepKeys ? [] : KEY_VARS);
  const out: Record<string, string> = {};
  for (const [name, value] of Object.entries(env)) {
    if (value === undefined || drop.has(name)) continue;
    out[name] = value;
  }
  return out;
}
