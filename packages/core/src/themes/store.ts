import {
  mkdirSync,
  readdirSync,
  readFileSync,
  renameSync,
  rmSync,
  statSync,
  writeFileSync,
} from "node:fs";
import { join } from "node:path";
import {
  type CustomTheme,
  type CustomThemeDraft,
  CustomThemeDraftSchema,
  CustomThemeIdSchema,
  CustomThemeSchema,
} from "@kivobot/contracts";
import { ulid } from "ulid";
import { CoreError, notFound } from "../errors";
import type { EventHub } from "../events";
import type { Clock, Logger } from "../ports";

// Custom themes (T27): one JSON file each in the data folder's `themes/`, named by id.
// Saving or removing one emits `theme.changed`, so other tabs update. Ids are lower case,
// and ids that start with `__` are kept for the page (the editor's preview is `__preview`).

/** The most custom themes one install keeps. */
export const MAX_THEMES = 200;
/** A `.tmp` file older than this was left by a write that never finished. */
const STALE_TMP_MS = 60_000;

export interface ThemeStoreDeps {
  dataDir: string;
  hub: EventHub;
  clock: Clock;
  log?: Logger;
  /** New ids. Defaults to a ULID. */
  newId?: () => string;
}

/** A stored id: the contract's id rules, lower case, and not starting with `__`. */
function validId(id: string): boolean {
  return (
    CustomThemeIdSchema.safeParse(id).success && id === id.toLowerCase() && !id.startsWith("__")
  );
}

export class ThemeStore {
  readonly dir: string;

  constructor(private readonly deps: ThemeStoreDeps) {
    this.dir = join(deps.dataDir, "themes");
    this.removeStaleTemp();
  }

  /** Clears `.tmp` files a crash left behind. */
  private removeStaleTemp(): void {
    let names: string[];
    try {
      names = readdirSync(this.dir);
    } catch {
      return;
    }
    const now = Date.now();
    for (const name of names) {
      if (!name.endsWith(".tmp")) continue;
      const path = join(this.dir, name);
      try {
        if (now - statSync(path).mtimeMs > STALE_TMP_MS) rmSync(path, { force: true });
      } catch {
        // Gone already.
      }
    }
  }

  /** Every readable theme, oldest first. A damaged file is skipped and logged. */
  list(): CustomTheme[] {
    let names: string[];
    try {
      names = readdirSync(this.dir);
    } catch {
      return [];
    }
    const out: CustomTheme[] = [];
    for (const name of names) {
      if (!name.endsWith(".json")) continue;
      const theme = this.read(name.slice(0, -5));
      if (theme) out.push(theme);
    }
    return out.sort((a, b) => a.createdAt.localeCompare(b.createdAt) || a.id.localeCompare(b.id));
  }

  get(id: string): CustomTheme | null {
    const key = id.toLowerCase();
    return validId(key) ? this.read(key) : null;
  }

  /** Creates a theme, or replaces the one with `id`. Returns what was stored. */
  save(input: CustomThemeDraft & { id?: string }): CustomTheme {
    const { id: givenId, ...rest } = input;
    const draft = CustomThemeDraftSchema.safeParse(rest);
    if (!draft.success) {
      throw new CoreError("invalid", draft.error.issues[0]?.message ?? "This theme is not valid.");
    }
    const now = new Date(this.deps.clock.now()).toISOString();
    const id = (givenId ?? (this.deps.newId ?? ulid)()).toLowerCase();
    if (!validId(id)) throw new CoreError("invalid", "That theme id is not valid.");
    const existing = this.read(id);
    if (!existing && this.list().length >= MAX_THEMES) {
      throw new CoreError(
        "invalid",
        `You have ${MAX_THEMES} themes, the most KivoBot keeps. Delete one to add another.`,
      );
    }
    const theme = CustomThemeSchema.parse({
      ...draft.data,
      id,
      createdAt: existing?.createdAt ?? now,
      updatedAt: now,
    });
    mkdirSync(this.dir, { recursive: true });
    const path = this.path(theme.id);
    const temp = `${path}.${process.pid}.tmp`;
    writeFileSync(temp, `${JSON.stringify(theme, null, 2)}\n`);
    renameSync(temp, path);
    this.deps.hub.commit((emit) => emit({ type: "theme.changed", id: theme.id, theme }));
    return theme;
  }

  remove(given: string): void {
    const id = given.toLowerCase();
    if (!this.get(id)) throw notFound("That theme");
    rmSync(this.path(id), { force: true });
    this.deps.hub.commit((emit) => emit({ type: "theme.changed", id, theme: null }));
  }

  private path(id: string): string {
    return join(this.dir, `${id}.json`);
  }

  private read(id: string): CustomTheme | null {
    if (!validId(id)) return null;
    try {
      const parsed = CustomThemeSchema.safeParse(JSON.parse(readFileSync(this.path(id), "utf8")));
      if (parsed.success && parsed.data.id === id) return parsed.data;
      this.deps.log?.warn("themes.unreadable", { id });
    } catch {
      // Missing, or not JSON.
    }
    return null;
  }
}
