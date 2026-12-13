// @kivobot/core/pages: files a bot shares as pages in the chat (M2, T50). The daemon calls
// `attachPages(runtime, files)` once at start with its file store; the `page_share` tool and
// the RPC handlers reach the same service through `pagesOf(runtime)`.

import type { Runtime } from "../runtime";
import type { PageFiles } from "./files";
import { PagesService, type PagesServiceOptions } from "./service";

export { cleanLine, decodeEntities } from "./entities";
export type { LiveFile, Located, PageFiles, PageOthers, PageRecord } from "./files";
export { extensionOf, isTextKind, maxBytesFor, megabytes, pageKindOf, pageMime } from "./kinds";
export {
  PAGE_WORDS,
  PagesService,
  type PagesServiceOptions,
  type ShareInput,
  type ShareResult,
} from "./service";

const made = new WeakMap<Runtime, PagesService>();

/** The pages of a runtime, or null before `attachPages`. */
export function pagesOf(runtime: Runtime): PagesService | null {
  return made.get(runtime) ?? null;
}

/** Makes the pages service and starts following runs. Calling it again returns the same one. */
export function attachPages(
  runtime: Runtime,
  files: PageFiles,
  options: PagesServiceOptions = {},
): PagesService {
  const existing = made.get(runtime);
  if (existing) return existing;
  const service = new PagesService(runtime, files, options);
  made.set(runtime, service);
  service.start();
  return service;
}

/** Stops following runs and forgets the service. */
export function detachPages(runtime: Runtime): void {
  made.get(runtime)?.stop();
  made.delete(runtime);
}
