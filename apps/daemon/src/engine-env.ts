// The environment for an engine process. API-key variables are removed so a stray one
// cannot switch billing (master plan 4.4, rule 2). An API-key connection comes later.

export const KEY_VARIABLES = [
  "ANTHROPIC_API_KEY",
  "ANTHROPIC_AUTH_TOKEN",
  "OPENAI_API_KEY",
  "CODEX_API_KEY",
] as const;

export function engineEnv(
  source: Record<string, string | undefined> = process.env,
): Record<string, string> {
  const env: Record<string, string> = {};
  for (const [key, value] of Object.entries(source)) {
    if (value === undefined) continue;
    if ((KEY_VARIABLES as readonly string[]).includes(key)) continue;
    if (key.startsWith("KIVOBOT_")) continue;
    env[key] = value;
  }
  return env;
}
