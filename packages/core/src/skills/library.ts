import {
  existsSync,
  lstatSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  renameSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { dirname, join, sep } from "node:path";
import { SKILL_LIMITS, type Skill, type SkillFile, SkillIdSchema } from "@kivobot/contracts";
import { CoreError, notFound } from "../errors";
import {
  checkSkillSize,
  formatSkillMarkdown,
  type ParsedSkill,
  parseSkillMarkdown,
  skillIdFrom,
} from "./parse";
import { STARTER_SKILLS, type StarterSkill } from "./starter";

// The skill library (M2, T43): one folder per skill under `<data>/skills/`, each with a
// SKILL.md and optional files. The library only reads and writes files. Nothing in a skill
// is ever run.

export const SKILL_FILE = "SKILL.md";
/** Starter skill ids already written once, so a deleted starter stays deleted. */
const SEEDED_FILE = ".seeded.json";

export interface SkillText {
  skill: Skill;
  /** The instructions: SKILL.md after the name and the description. */
  instructions: string;
  /** The whole SKILL.md. */
  raw: string;
}

export interface SkillInput {
  /** Left out: a new skill, its id made from the name. */
  id?: string;
  name: string;
  description: string;
  instructions: string;
}

const isStarterText = (starter: StarterSkill | undefined, raw: string): boolean =>
  starter !== undefined && raw === formatSkillMarkdown(starter);

/** A path inside a skill folder, with `/`, or null when it would leave the folder. */
export function cleanSkillPath(path: string): string | null {
  const parts = path.replace(/\\/g, "/").split("/");
  const kept: string[] = [];
  for (const part of parts) {
    if (part === "" || part === ".") continue;
    if (part === "..") return null;
    kept.push(part);
  }
  if (kept.length === 0 || path.startsWith("/") || /^[A-Za-z]:/.test(path)) return null;
  return kept.join("/");
}

const hidden = (path: string): boolean => path.split("/").some((p) => p.startsWith("."));

/** Base64 to bytes. Node skips characters that are not base64, so this never throws. */
const decode = (base64: string): Uint8Array => Uint8Array.from(Buffer.from(base64, "base64"));

/** A path as a case-insensitive file system such as macOS's sees it. */
const foldPath = (path: string): string => path.normalize("NFC").toLowerCase();

/** A file the library writes first under this name, then renames into place. */
const TEMP_FILE = /\.tmp-\d+$/;
/** A folder an import writes first, then renames into place. */
const STAGING_PREFIX = ".import-";

/**
 * Refuses paths that would land on the same file on a case-insensitive disk (a.txt and
 * A.txt), a file that is also a folder on another path, and a second SKILL.md below the top.
 */
function checkPaths(paths: readonly string[]): void {
  const seen = new Map<string, string>();
  for (const path of paths) {
    const folded = foldPath(path);
    const other = seen.get(folded);
    if (other !== undefined) {
      throw new CoreError(
        "invalid",
        `"${other}" and "${path}" would be the same file on this Mac. Rename one of them.`,
      );
    }
    seen.set(folded, path);
  }
  for (const path of paths) {
    const parts = foldPath(path).split("/");
    if (parts.length > 1 && parts.at(-1) === "skill.md") {
      throw new CoreError(
        "invalid",
        `"${path}" is a second SKILL.md inside the skill. A skill has one, at its top.`,
      );
    }
    for (let i = 1; i < parts.length; i++) {
      const folder = parts.slice(0, i).join("/");
      const file = seen.get(folder);
      if (file !== undefined) {
        throw new CoreError("invalid", `"${file}" is a file and a folder at once. Rename it.`);
      }
    }
  }
}

/** True when the bytes look like text: valid UTF-8 and no NUL bytes. */
export function isText(bytes: Uint8Array): boolean {
  if (bytes.includes(0)) return false;
  try {
    new TextDecoder("utf-8", { fatal: true }).decode(bytes);
    return true;
  } catch {
    return false;
  }
}

export class SkillLibrary {
  constructor(readonly dir: string) {}

  // ---- reading ----

  /** Every readable skill, by name. A folder whose SKILL.md is broken or too large is left out. */
  list(): Skill[] {
    if (!existsSync(this.dir)) return [];
    const out: Skill[] = [];
    for (const name of readdirSync(this.dir)) {
      if (!SkillIdSchema.safeParse(name).success) continue;
      try {
        const text = this.readText(name);
        if (text) out.push(text.skill);
      } catch {
        // A broken skill is left out of the list. Its folder stays for the user to fix.
      }
    }
    return out.sort((a, b) => a.name.localeCompare(b.name) || a.id.localeCompare(b.id));
  }

  /** One skill, or null when there is none with that id. Throws when its SKILL.md is broken. */
  get(id: string): SkillText | null {
    if (!SkillIdSchema.safeParse(id).success) return null;
    return this.readText(id);
  }

  has(id: string): boolean {
    if (!SkillIdSchema.safeParse(id).success) return false;
    try {
      return (
        lstatSync(join(this.dir, id)).isDirectory() && existsSync(join(this.dir, id, SKILL_FILE))
      );
    } catch {
      return false;
    }
  }

  /**
   * One optional file of a skill, as text. Refused when the path leaves the folder, the file
   * is not in the skill, is larger than 50 KB, or is not text.
   */
  readFile(id: string, path: string): string {
    const text = this.get(id);
    if (!text) throw notFound("That skill");
    const clean = cleanSkillPath(path);
    if (!clean || !text.skill.files.includes(clean)) {
      throw new CoreError(
        "not_found",
        `The skill "${text.skill.name}" has no file "${path}".${text.skill.files.length > 0 ? ` Its files: ${text.skill.files.join(", ")}.` : " It has no other files."}`,
      );
    }
    const full = join(this.dir, id, ...clean.split("/"));
    const stat = lstatSync(full);
    if (!stat.isFile()) throw new CoreError("invalid", "That is not a file.");
    if (stat.size > SKILL_LIMITS.fileBytes) {
      throw new CoreError("invalid", `"${clean}" is larger than 50 KB, so it is not read.`);
    }
    const bytes = new Uint8Array(readFileSync(full));
    if (!isText(bytes)) throw new CoreError("invalid", `"${clean}" is not a text file.`);
    return new TextDecoder().decode(bytes);
  }

  private readText(id: string): SkillText | null {
    const folder = join(this.dir, id);
    const file = join(folder, SKILL_FILE);
    if (!existsSync(file)) return null;
    // A linked skill folder could point anywhere on the Mac, so it is not followed either.
    if (!lstatSync(folder).isDirectory()) {
      throw new CoreError("invalid", "The skill's folder is a link, not a plain folder.");
    }
    const stat = lstatSync(file);
    // A link could point anywhere on the Mac, so it is not followed.
    if (!stat.isFile()) throw new CoreError("invalid", "SKILL.md is not a plain file.");
    if (stat.size > SKILL_LIMITS.fileBytes) checkSkillSize("x".repeat(stat.size));
    const raw = readFileSync(file, "utf8");
    const parsed = parseSkillMarkdown(raw);
    const starter = STARTER_SKILLS.find((s) => s.id === id);
    return {
      skill: {
        id,
        name: parsed.name,
        description: parsed.description,
        source: isStarterText(starter, raw) ? "starter" : "user",
        files: this.filesOf(folder),
        bytes: stat.size,
        updatedAt: stat.mtime.toISOString(),
      },
      instructions: parsed.instructions,
      raw,
    };
  }

  /** The optional files, relative and sorted. Links and hidden files are left out. */
  private filesOf(folder: string): string[] {
    const out: string[] = [];
    const walk = (dir: string, prefix: string, depth: number) => {
      if (depth > 4) return;
      for (const name of readdirSync(dir).sort()) {
        if (name.startsWith(".")) continue;
        const rel = prefix ? `${prefix}/${name}` : name;
        if (rel === SKILL_FILE) continue;
        const stat = lstatSync(join(dir, name));
        if (stat.isDirectory()) walk(join(dir, name), rel, depth + 1);
        else if (stat.isFile()) out.push(rel);
        if (out.length >= SKILL_LIMITS.files) return;
      }
    };
    walk(folder, "", 0);
    return out.slice(0, SKILL_LIMITS.files);
  }

  // ---- writing ----

  /** Writes a skill's SKILL.md from the editor. Its other files stay as they are. */
  save(input: SkillInput): Skill {
    const parsed: ParsedSkill = {
      name: input.name,
      description: input.description,
      instructions: input.instructions,
    };
    const raw = formatSkillMarkdown(parsed);
    // Parse what will be written, so the editor gets the same errors an import would.
    parseSkillMarkdown(raw);
    let id: string;
    if (input.id !== undefined) {
      if (!this.has(input.id)) throw notFound("That skill");
      id = input.id;
    } else {
      this.checkRoom();
      id = this.freeId(skillIdFrom(input.name));
    }
    this.writeAtomic(join(this.dir, id, SKILL_FILE), raw);
    return this.mustGet(id);
  }

  /**
   * Adds a skill from files the user picked: one Markdown file, or a folder with a SKILL.md.
   * The skill gets a new id when one with the same id exists; nothing is replaced.
   */
  import(files: readonly SkillFile[]): Skill {
    this.checkRoom();
    const cleaned = files
      .map((f) => ({ path: cleanSkillPath(f.path), base64: f.base64, given: f.path }))
      .filter((f) => f.path === null || !hidden(f.path));
    const bad = cleaned.find((f) => f.path === null);
    if (bad) throw new CoreError("invalid", `"${bad.given}" is not a path inside the skill.`);
    const entries = cleaned as Array<{ path: string; base64: string; given: string }>;
    if (entries.length === 0) throw new CoreError("invalid", "There is no file to add.");

    // A folder: every path starts with the same folder name, which is left off.
    const tops = new Set(entries.map((e) => (e.path.includes("/") ? e.path.split("/")[0] : "")));
    const [onlyTop] = [...tops];
    const folderName = tops.size === 1 && onlyTop ? onlyTop : null;
    const inner = entries.map((e) => ({
      ...e,
      path: folderName ? e.path.slice(folderName.length + 1) : e.path,
    }));
    checkPaths(inner.map((e) => e.path));

    let skillEntry = inner.find((e) => foldPath(e.path) === "skill.md");
    if (!skillEntry && inner.length === 1 && /\.(md|markdown)$/i.test(inner[0]?.path ?? "")) {
      skillEntry = inner[0];
    }
    if (!skillEntry) {
      throw new CoreError(
        "invalid",
        "A skill folder needs a SKILL.md with a name, a one-line description, and instructions.",
      );
    }
    const others = inner.filter((e) => e !== skillEntry);
    if (others.length > SKILL_LIMITS.files) {
      throw new CoreError(
        "invalid",
        `A skill can hold at most ${SKILL_LIMITS.files} files besides SKILL.md. This one has ${others.length}.`,
      );
    }
    const skillBytes = decode(skillEntry.base64);
    if (skillBytes.byteLength > SKILL_LIMITS.fileBytes) {
      throw new CoreError(
        "invalid",
        `SKILL.md is larger than ${SKILL_LIMITS.fileBytes / 1024} KB. Make it shorter, or move details into other files of the skill.`,
      );
    }
    if (!isText(skillBytes)) throw new CoreError("invalid", "SKILL.md is not a text file.");
    const raw = new TextDecoder().decode(skillBytes);
    const parsed = parseSkillMarkdown(raw);
    const decoded = others.map((e) => ({ path: e.path, bytes: decode(e.base64) }));
    const total = skillBytes.byteLength + decoded.reduce((n, f) => n + f.bytes.byteLength, 0);
    if (total > SKILL_LIMITS.folderBytes) {
      throw new CoreError(
        "invalid",
        `A skill can be at most ${SKILL_LIMITS.folderBytes / 1024} KB in all. This one is ${Math.ceil(total / 1024)} KB.`,
      );
    }

    const id = this.freeId(skillIdFrom(folderName ?? parsed.name));
    // Everything goes into a hidden folder first, then the folder is renamed into place, so a
    // half-written skill never shows.
    mkdirSync(this.dir, { recursive: true });
    const staging = join(this.dir, `${STAGING_PREFIX}${id}-${Date.now()}`);
    const final = join(this.dir, id);
    let placed = false;
    try {
      mkdirSync(staging, { recursive: true });
      writeFileSync(join(staging, SKILL_FILE), raw);
      for (const file of decoded) {
        const target = join(staging, ...file.path.split("/"));
        if (!target.startsWith(staging + sep)) throw new CoreError("invalid", "A path is unsafe.");
        mkdirSync(dirname(target), { recursive: true });
        writeFileSync(target, file.bytes);
      }
      renameSync(staging, final);
      placed = true;
      return this.mustGet(id);
    } catch (error) {
      // Nothing half-made stays: neither the staging folder nor a skill that cannot be read.
      rmSync(staging, { recursive: true, force: true });
      if (placed) rmSync(final, { recursive: true, force: true });
      throw error;
    }
  }

  /**
   * Removes what an interrupted write left behind: staging folders of imports, and temporary
   * files next to SKILL.md and the starter list. The daemon calls it at start.
   */
  sweep(): number {
    if (!existsSync(this.dir)) return 0;
    let removed = 0;
    const dropTemps = (folder: string) => {
      for (const name of readdirSync(folder)) {
        if (!TEMP_FILE.test(name)) continue;
        rmSync(join(folder, name), { force: true });
        removed++;
      }
    };
    for (const name of readdirSync(this.dir)) {
      const path = join(this.dir, name);
      if (name.startsWith(STAGING_PREFIX)) {
        rmSync(path, { recursive: true, force: true });
        removed++;
      } else if (SkillIdSchema.safeParse(name).success && lstatSync(path).isDirectory()) {
        dropTemps(path);
      }
    }
    dropTemps(this.dir);
    return removed;
  }

  /** Deletes a skill's folder. */
  delete(id: string): void {
    if (!this.has(id)) throw notFound("That skill");
    rmSync(join(this.dir, id), { recursive: true, force: true });
  }

  /**
   * Writes the starter skills that were never written before. A starter the user deleted, or
   * a folder of the same name the user made, is left alone. Returns the ids written.
   */
  seed(starters: readonly StarterSkill[] = STARTER_SKILLS): string[] {
    mkdirSync(this.dir, { recursive: true });
    const seededPath = join(this.dir, SEEDED_FILE);
    let seeded: string[] = [];
    try {
      const parsed = JSON.parse(readFileSync(seededPath, "utf8")) as unknown;
      if (Array.isArray(parsed)) seeded = parsed.filter((x): x is string => typeof x === "string");
    } catch {
      seeded = [];
    }
    const written: string[] = [];
    for (const starter of starters) {
      if (seeded.includes(starter.id)) continue;
      seeded.push(starter.id);
      if (existsSync(join(this.dir, starter.id))) continue;
      this.writeAtomic(join(this.dir, starter.id, SKILL_FILE), formatSkillMarkdown(starter));
      written.push(starter.id);
    }
    this.writeAtomic(seededPath, `${JSON.stringify(seeded, null, 2)}\n`);
    return written;
  }

  // ---- helpers ----

  private mustGet(id: string): Skill {
    const text = this.get(id);
    if (!text) throw new CoreError("internal", "The skill was written but cannot be read back.");
    return text.skill;
  }

  private checkRoom(): void {
    if (!existsSync(this.dir)) return;
    const count = readdirSync(this.dir).filter((n) => SkillIdSchema.safeParse(n).success).length;
    if (count >= SKILL_LIMITS.library) {
      throw new CoreError(
        "invalid",
        `The library holds ${SKILL_LIMITS.library} skills, the most it can. Delete one first.`,
      );
    }
  }

  /** The id, or the id with -2, -3, … when a folder of that name exists. */
  private freeId(base: string): string {
    const taken = (id: string) => existsSync(join(this.dir, id));
    if (!taken(base)) return base;
    for (let n = 2; n < 1000; n++) {
      const suffix = `-${n}`;
      const id = `${base.slice(0, SKILL_LIMITS.id - suffix.length).replace(/-+$/, "")}${suffix}`;
      if (!taken(id)) return id;
    }
    throw new CoreError("conflict", "There are too many skills with that name.");
  }

  private writeAtomic(path: string, text: string): void {
    mkdirSync(dirname(path), { recursive: true });
    const temp = `${path}.tmp-${process.pid}`;
    writeFileSync(temp, text);
    renameSync(temp, path);
  }
}
