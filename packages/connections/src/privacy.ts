// Nothing stored or logged for a connection may name a person: no email address, no
// organisation or account id, no token (master plan 4.11 and 7.2). Adapters already keep only
// safe fields. This is the second check, at the point where a probe result becomes a row.

const EMAIL = /[A-Za-z0-9._%+-]+@[A-Za-z0-9-]+(?:\.[A-Za-z0-9-]+)*\.[A-Za-z]{2,}/g;
const UUID = /\b[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}\b/gi;
const ORG_ID = /\b(?:org|user|acct|account|workspace)[-_][A-Za-z0-9]{6,}\b/gi;
const BEARER = /\bBearer\s+\S+/gi;
const KNOWN_KEYS =
  /\b(?:sk-[A-Za-z0-9_-]{8,}|(?:ghp|gho|ghs|github_pat)_[A-Za-z0-9_]{8,}|xox[abpr]-[A-Za-z0-9-]{8,})/g;
const JWT = /\beyJ[A-Za-z0-9_-]{8,}\.[A-Za-z0-9_-]{8,}(?:\.[A-Za-z0-9_-]+)?/g;
/** A long run of letters and digits with both in it: how most tokens look. No `/`, so paths pass. */
const LONG_SECRET = /\b(?=[A-Za-z0-9_+=-]*\d)(?=[A-Za-z0-9_+=-]*[A-Za-z])[A-Za-z0-9_+=-]{32,}\b/g;

const PATTERNS = [EMAIL, BEARER, KNOWN_KEYS, JWT, UUID, ORG_ID, LONG_SECRET];

/** True when the text holds something that looks like an email, an id, or a token. */
export function holdsIdentity(text: string): boolean {
  return PATTERNS.some((pattern) => {
    pattern.lastIndex = 0;
    const hit = pattern.test(text);
    pattern.lastIndex = 0;
    return hit;
  });
}

/** Replaces each email, id, or token with "[removed]". */
export function redact(text: string): string {
  let out = text;
  for (const pattern of PATTERNS) out = out.replace(pattern, "[removed]");
  return out;
}

// biome-ignore lint/suspicious/noControlCharactersInRegex: removing terminal codes on purpose
const CONTROL = /\x1b\[[0-9;?]*[ -/]*[@-~]|\x1b\][^\x07]*(?:\x07|\x1b\\)|[\x00-\x08\x0b-\x1f\x7f]/g;

/** One line of plain text for the user: no terminal codes, no identity, at most 200 characters. */
export function plainLine(text: string, max = 200): string {
  const line = redact(text.replace(CONTROL, "").replace(/\s+/g, " ").trim());
  return line.length > max ? `${line.slice(0, max - 1)}…` : line;
}

/** The value, or null when it holds identity. For short fields such as a plan label. */
export function safeOrNull(value: string | null | undefined): string | null {
  if (typeof value !== "string") return null;
  const trimmed = value.trim();
  if (!trimmed || holdsIdentity(trimmed)) return null;
  return trimmed;
}
