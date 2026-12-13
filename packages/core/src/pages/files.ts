import type { PageKind, PageStatus, PageVersion } from "@kivobot/contracts";

// What the pages service needs from the file system (M2, T50). The daemon implements it in
// apps/daemon/src/pages/store.ts; tests use an in-memory one.

/** One shared page, as `<data>/pages/<botId>/pages.json` keeps it. */
export interface PageRecord {
  /** The page id. */
  id: string;
  /** The `page` item in the chat. */
  itemId: string;
  botId: string;
  /** The group chat it was shared in, or null for the bot's own chat. */
  groupId: string | null;
  /** Relative to the bot's workspace, with `/` between folders. */
  path: string;
  fileName: string;
  kind: PageKind;
  /** The extension the version copies keep, in lower case. */
  ext: string;
  title: string;
  summary: string;
  status: PageStatus;
  /** The live file's size and change time when it was last looked at. null while it is gone. */
  seen: { bytes: number; mtimeMs: number } | null;
  /** The saved copies that still exist, oldest first. Never empty. */
  versions: PageVersion[];
  /**
   * HTML only: the signature of the page's other files (scripts, styles, pictures) when they
   * were last copied. A different one means a new version, even when the page itself is the same.
   */
  othersSeen?: string;
  /** HTML only: the bytes of the other files kept with each version, by version number. */
  otherBytes?: Record<string, number>;
  createdAt: string;
}

/** The other files an HTML page would take with it right now. */
export interface PageOthers {
  /** Changes when one of them is added, removed, or changed. "" when there are none. */
  signature: string;
  bytes: number;
}

/** A path a bot gave, looked up inside its workspace. */
export type Located =
  | { ok: true; rel: string; full: string; bytes: number; mtimeMs: number }
  | { ok: false; problem: "outside" | "link" | "missing" | "folder" };

/** The live file of a page right now. */
export interface LiveFile {
  /** The bot's workspace, and the file's path in it with `/` between folders. */
  workspace: string;
  rel: string;
  full: string;
  bytes: number;
  mtimeMs: number;
}

export interface PageFiles {
  /**
   * Looks up `path` (relative to `workspace`, or absolute inside it). Refuses a path outside
   * the workspace, one that goes through a link or ends at one, a folder, and a missing file.
   */
  locate(workspace: string, path: string): Located;
  /** The live file at `rel`, or null when it is gone, a link, behind a link, or not a file. */
  stat(workspace: string, rel: string): LiveFile | null;
  /** The SHA-256 of a file, as 64 lowercase hex digits. */
  sha256(file: LiveFile): string;
  /**
   * The other files in an HTML page's folder and below that a version would take with it:
   * no links, no hidden files, a fixed list of types, at most 50.
   */
  others(workspace: string, rel: string): PageOthers;
  /**
   * Copies the file as one version. With `withOthers` (HTML), the page's other files are
   * copied beside it, so the version never reads the bot's folder again. Returns the copy's
   * size and SHA-256, and what was copied with it.
   */
  saveVersion(
    botId: string,
    pageId: string,
    version: number,
    ext: string,
    file: LiveFile,
    withOthers: boolean,
  ): { bytes: number; sha256: string; others: PageOthers };
  /** Deletes one version copy and the other files kept with it. */
  deleteVersion(botId: string, pageId: string, version: number, ext: string): void;
  /** The full path of one version copy. */
  versionPath(botId: string, pageId: string, version: number, ext: string): string;
  /** The bot's pages as last saved. Empty when it has none. */
  load(botId: string): PageRecord[];
  save(botId: string, records: readonly PageRecord[]): void;
  /** Deletes every page of a bot. */
  removeBot(botId: string): void;
  /** A folder as the user reads it, such as `~/KivoBot/kivo`. */
  folderLabel(path: string): string;
}
