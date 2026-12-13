// Builds the copy book from the copy files. Kept apart from `copy/` so the glob that finds
// copy files never picks it up.

export type CopyModule = { default: Record<string, unknown> };

/** `./chat.ts` gives the key `chat`. en.ts and files starting with `_` are left out. */
export function collectCopy(
  modules: Record<string, CopyModule>,
): Record<string, Record<string, unknown>> {
  const book: Record<string, Record<string, unknown>> = {};
  for (const [path, module] of Object.entries(modules)) {
    const key = /\.\/([^/]+)\.ts$/.exec(path)?.[1];
    if (!key || key === "en" || key.startsWith("_") || key.endsWith(".test")) continue;
    if (typeof module.default !== "object" || module.default === null) {
      throw new Error(`copy/${key}.ts must export an object as default`);
    }
    book[key] = module.default;
  }
  return book;
}

/** Fills `{name}` slots. A slot with no value stays as written. */
export function fill(template: string, vars: Record<string, string | number> = {}): string {
  return template.replace(/\{(\w+)\}/g, (slot, name: string) =>
    name in vars ? String(vars[name]) : slot,
  );
}
