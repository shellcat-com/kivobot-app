// @kivobot/core/helpers: temporary helpers on any connected provider and model (master plan
// 4.20). `attachHelpers(runtime, { models })` builds the service once per runtime and registers
// it with the run service; the bot tools and the `helpers.review` handler find it again with
// `helpersOf(runtime)`.
//
// The daemon attaches it before `runtime.start()`, so the turn-context line about helpers a
// restart cut off is in place for the first turn, and detaches it when it stops.

import type { Runtime } from "../runtime";
import { type HelperModelSource, HelperService } from "./service";

export {
  answersText,
  type HelperView,
  labelOf,
  noResult,
  questionText,
  refusalText,
  resultBlock,
  titleOf,
} from "./format";
export {
  BRIEF_MAX,
  HELPERS_PER_JOB,
  PREVIEW_MAX,
  QUESTION_WAIT_MS,
  REQUEST_ID_MAX,
  RESULT_MAX,
  STATUS_IDS_MAX,
  TITLE_MAX,
} from "./limits";
export { buildHelperInstructions, buildReviewBrief, ROLE_LINES } from "./prompt";
export {
  type HelperCallOptions,
  type HelperModelSource,
  type HelperModelsView,
  type HelperModelView,
  type HelperProviderView,
  type HelperReply,
  type HelperRequest,
  HelperService,
  type HelperServiceDeps,
  type HelperWaitOptions,
  type RefusalCode,
  type UnavailableReason,
  WRITER_WAIT,
} from "./service";

const services = new WeakMap<Runtime, HelperService>();

/** Builds the helper service for this runtime and registers it. The same service every time. */
export function attachHelpers(
  runtime: Runtime,
  options: { models: HelperModelSource },
): HelperService {
  const existing = services.get(runtime);
  if (existing) return existing;
  const service = new HelperService({
    store: runtime.store,
    hub: runtime.hub,
    clock: runtime.clock,
    orchestrator: runtime.orchestrator,
    log: runtime.log,
    settings: () => runtime.settings(),
    models: options.models,
  });
  service.attach();
  services.set(runtime, service);
  return service;
}

/** The service attached to this runtime, or null before `attachHelpers`. */
export function helpersOf(runtime: Runtime): HelperService | null {
  return services.get(runtime) ?? null;
}

/** Removes the service's handler, providers, gate, and timers. */
export function detachHelpers(runtime: Runtime): void {
  services.get(runtime)?.detach();
  services.delete(runtime);
}
