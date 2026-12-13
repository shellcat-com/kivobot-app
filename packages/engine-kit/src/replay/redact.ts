// Cleans a message before it is written to a committed transcript. Transcripts hold no email
// address, account id, token, real home path, plan or rate-limit detail, and no trace of the
// account's claude.ai connectors (packet T02).

export interface RedactOptions {
  /** The real home folder, replaced by /Users/dev. */
  home?: string;
  /** The real user name, replaced by dev. Ignored when shorter than 4 characters. */
  user?: string;
  /** Secrets known to the caller, such as the session's MCP token. Each becomes "test-token". */
  secrets?: string[];
}

const BLANK = "<redacted>";

/** Keys whose value names an account or an organization. */
const ACCOUNT_KEYS = new Set([
  "email",
  "accountId",
  "account_id",
  "accountUuid",
  "account_uuid",
  "chatgpt_account_id",
  "organization",
  "organizationId",
  "organization_id",
  "organizationUuid",
  "organization_uuid",
  "orgId",
  "org_id",
  "userId",
  "user_id",
  "workspaceName",
  "workspace_name",
  "hostname",
  "hostName",
  "host_name",
  "installationId",
  "installation_id",
  "machineId",
  "machine_id",
  "deviceId",
  "device_id",
]);

/** Keys whose value tells what plan the account is on or how much of it is used. */
const PLAN_KEYS = new Set(["rate_limit_info", "planType"]);

const SECRET_KEY = /^(authorization|x-api-key|cookie|set-cookie)$|token|secret|password/i;

/** The account's claude.ai connectors: servers with this source, tools with this prefix. */
const CONNECTOR_SOURCE = "claudeai";
const CONNECTOR_TOOL_PREFIX = "mcp__claude_ai_";

export function redactText(text: string, options: RedactOptions = {}): string {
  let out = text;
  for (const secret of options.secrets ?? [])
    if (secret) out = out.split(secret).join("test-token");
  if (options.home) out = out.split(options.home).join("/Users/dev");
  // Every /Users/<name> except exactly /Users/dev. A name may hold dots, but does not end
  // with one, so the full stop after "/Users/dev." stays.
  out = out.replace(/\/Users\/([A-Za-z0-9_-]+(?:\.[A-Za-z0-9_-]+)*)/g, (match, name) =>
    name === "dev" ? match : "/Users/dev",
  );
  if (options.user && options.user.length >= 4) out = out.split(options.user).join("dev");
  out = out.replace(/[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}/g, "dev@example.com");
  out = out.replace(/\b(Bearer)\s+(?!test-token\b)[A-Za-z0-9._~+/=-]{8,}/gi, "$1 test-token");
  // Basic credentials are base64. A plain lower-case word after "Basic" is left alone.
  out = out.replace(
    /\b(Basic)\s+(?!test-token\b)(?![a-z]+(?![A-Za-z0-9+/=]))[A-Za-z0-9+/]{8,}={0,2}/gi,
    "$1 test-token",
  );
  out = out.replace(/([?&]token=)(?!test-token(?![^&#\s"'<>]))[^&#\s"'<>]+/gi, "$1test-token");
  out = out.replace(/\beyJ[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]{10,}/g, "<jwt>");
  out = out.replace(/\bsk-[A-Za-z0-9_-]{16,}/g, "<key>");
  return out;
}

/**
 * Applies redactText to every string and every object key. Blanks values under account,
 * plan, and secret keys. Drops claude.ai connector servers and tools from lists.
 */
export function redactValue<T>(value: T, options: RedactOptions = {}): T {
  if (typeof value === "string") return redactText(value, options) as T;
  if (Array.isArray(value)) {
    return value.filter((v) => !isConnectorEntry(v)).map((v) => redactValue(v, options)) as T;
  }
  if (typeof value === "object" && value !== null) {
    const out: Record<string, unknown> = {};
    for (const [rawKey, v] of Object.entries(value)) {
      const key = redactText(rawKey, options);
      if (v === null || v === undefined) out[key] = v;
      else if (rawKey === "email") out[key] = "dev@example.com";
      else if (ACCOUNT_KEYS.has(rawKey) || PLAN_KEYS.has(rawKey)) out[key] = BLANK;
      else if (SECRET_KEY.test(rawKey)) out[key] = blankSecret(rawKey, v);
      else out[key] = redactValue(v, options);
    }
    return out as T;
  }
  return value;
}

function isConnectorEntry(value: unknown): boolean {
  if (typeof value === "string") return value.startsWith(CONNECTOR_TOOL_PREFIX);
  if (typeof value !== "object" || value === null) return false;
  const entry = value as { source?: unknown; name?: unknown };
  if (entry.source === CONNECTOR_SOURCE) return true;
  return typeof entry.name === "string" && entry.name.startsWith(CONNECTOR_TOOL_PREFIX);
}

/**
 * Blanks every string under a secret key. Numbers stay, so token counts such as
 * `input_tokens` are kept. An Authorization value keeps its scheme: "Bearer test-token".
 */
function blankSecret(key: string, value: unknown): unknown {
  if (typeof value === "string") {
    if (value === "") return value;
    if (key.toLowerCase() !== "authorization") return BLANK;
    const scheme = /^(Bearer|Basic)\s/i.exec(value);
    return scheme ? `${scheme[1]} test-token` : "test-token";
  }
  if (Array.isArray(value)) return value.map((v) => blankSecret(key, v));
  if (typeof value === "object" && value !== null) {
    const out: Record<string, unknown> = {};
    for (const [k, v] of Object.entries(value)) out[k] = blankSecret(key, v);
    return out;
  }
  return value;
}
