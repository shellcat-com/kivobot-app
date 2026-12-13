import type { HighlighterCore, ThemedToken } from "shiki/core";

// Code highlighting with Shiki, loaded the first time a code block appears. The theme writes
// CSS variables, not colours, and `SYNTAX_VARS` maps them to KivoBot's tokens, so every
// theme, scheme, and contrast setting applies to code too.

const LANGS: Record<string, () => Promise<unknown>> = {
  typescript: () => import("shiki/langs/typescript.mjs"),
  tsx: () => import("shiki/langs/tsx.mjs"),
  javascript: () => import("shiki/langs/javascript.mjs"),
  jsx: () => import("shiki/langs/jsx.mjs"),
  json: () => import("shiki/langs/json.mjs"),
  bash: () => import("shiki/langs/bash.mjs"),
  python: () => import("shiki/langs/python.mjs"),
  diff: () => import("shiki/langs/diff.mjs"),
  css: () => import("shiki/langs/css.mjs"),
  html: () => import("shiki/langs/html.mjs"),
  markdown: () => import("shiki/langs/markdown.mjs"),
  yaml: () => import("shiki/langs/yaml.mjs"),
  toml: () => import("shiki/langs/toml.mjs"),
  rust: () => import("shiki/langs/rust.mjs"),
  go: () => import("shiki/langs/go.mjs"),
  swift: () => import("shiki/langs/swift.mjs"),
  sql: () => import("shiki/langs/sql.mjs"),
};

const ALIASES: Record<string, string> = {
  ts: "typescript",
  mts: "typescript",
  cts: "typescript",
  js: "javascript",
  mjs: "javascript",
  cjs: "javascript",
  sh: "bash",
  shell: "bash",
  shellscript: "bash",
  zsh: "bash",
  console: "bash",
  py: "python",
  yml: "yaml",
  md: "markdown",
  rs: "rust",
  golang: "go",
  jsonc: "json",
  patch: "diff",
};

/** The grammar name for a fence's language, or null when it is not one we load. */
export function grammarFor(language: string | null): string | null {
  if (language === null) return null;
  const name = language.toLowerCase();
  const resolved = ALIASES[name] ?? name;
  return resolved in LANGS ? resolved : null;
}

/**
 * Token roles mapped to tokens. The code colours are their own tokens, not bot colours,
 * because a bot colour means "this bot". tokens.css checks their contrast in every theme.
 */
export const SYNTAX_VARS: Record<string, string> = {
  "--kv-syn-foreground": "var(--text)",
  "--kv-syn-background": "transparent",
  "--kv-syn-token-comment": "var(--text-muted)",
  "--kv-syn-token-punctuation": "var(--text-muted)",
  "--kv-syn-token-keyword": "var(--code-keyword)",
  "--kv-syn-token-string": "var(--code-string)",
  "--kv-syn-token-string-expression": "var(--code-string)",
  "--kv-syn-token-function": "var(--code-function)",
  "--kv-syn-token-constant": "var(--code-constant)",
  "--kv-syn-token-parameter": "var(--code-parameter)",
  "--kv-syn-token-link": "var(--text)",
  "--kv-syn-token-inserted": "var(--success)",
  "--kv-syn-token-deleted": "var(--danger)",
  "--kv-syn-token-changed": "var(--warning)",
};

let highlighter: Promise<HighlighterCore> | null = null;
const loaded = new Map<string, Promise<void>>();

/**
 * Runs `load` once per key. A load that fails is forgotten, so the next call tries again
 * and one bad network moment does not turn highlighting off for the whole session.
 */
export function loadOnce(
  cache: Map<string, Promise<void>>,
  key: string,
  load: () => Promise<void>,
): Promise<void> {
  const known = cache.get(key);
  if (known) return known;
  const ready = load().catch((error: unknown) => {
    if (cache.get(key) === ready) cache.delete(key);
    throw error;
  });
  cache.set(key, ready);
  return ready;
}

async function getHighlighter(): Promise<HighlighterCore> {
  highlighter ??= (async () => {
    const [{ createHighlighterCore, createCssVariablesTheme }, { createOnigurumaEngine }] =
      await Promise.all([import("shiki/core"), import("shiki/engine/oniguruma")]);
    return createHighlighterCore({
      themes: [createCssVariablesTheme({ name: "kivo", variablePrefix: "--kv-syn-" })],
      langs: [],
      engine: createOnigurumaEngine(import("shiki/wasm")),
    });
  })();
  return highlighter;
}

/** Tokens for a code block, or null when the language is not known or loading failed. */
export async function tokenize(
  code: string,
  language: string | null,
): Promise<ThemedToken[][] | null> {
  const grammar = grammarFor(language);
  if (grammar === null) return null;
  try {
    const h = await getHighlighter();
    const load = LANGS[grammar];
    if (!load) return null;
    await loadOnce(loaded, grammar, () =>
      load().then((mod) => h.loadLanguage((mod as { default: never }).default)),
    );
    return h.codeToTokens(code, { lang: grammar, theme: "kivo" }).tokens;
  } catch {
    return null;
  }
}
