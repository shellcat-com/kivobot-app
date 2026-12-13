// @kivobot/core: what a flow means. Runs, queue, approvals, and later the supervisor,
// prompt, team bus, memory, and scheduler. Each folder is its own module, imported by
// subpath, such as `@kivobot/core/runs`. This file names the main entry points only.

export { CoreError } from "./errors";
export type { CoreStore } from "./ports";
export { Runtime, type RuntimeDeps } from "./runtime";
