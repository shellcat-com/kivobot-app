// @kivobot/core/handoff: hand-off between bots and chats as text (master plan 4.18).
// `handoffOf(runtime)` gives the one service of a runtime. It uses `sharesOf(runtime)`.
//
// The daemon calls `handoffOf(runtime)` before `runtime.start()`, so the notes follow every
// run change during recovery, and `.start()` after it.

import type { Runtime } from "../runtime";
import { sharesOf } from "../shares";
import { HandoffService } from "./service";

export {
  HANDOFF_REQUEST_CHARS,
  type HandOffInput,
  HandoffService,
  type HandoffServiceDeps,
} from "./service";
export {
  CHAT_READ_CHARS,
  type ChatReadPage,
  chatReadPage,
  exportChat,
  firstLines,
  HANDOFF_PART_CHARS,
  handoffPart,
  stamp,
} from "./transcript";

export interface Handoff {
  service: HandoffService;
  start(): void;
  stop(): void;
}

const made = new WeakMap<Runtime, Handoff>();

/** The hand-off service of a runtime. The same one every time. */
export function handoffOf(runtime: Runtime): Handoff {
  const existing = made.get(runtime);
  if (existing) return existing;
  const { store, hub, clock, orchestrator, log } = runtime;
  const service = new HandoffService({
    store,
    hub,
    clock,
    orchestrator,
    shares: sharesOf(runtime).service,
    log,
  });
  const handoff: Handoff = {
    service,
    start: () => service.start(),
    stop() {
      service.stop();
      made.delete(runtime);
    },
  };
  made.set(runtime, handoff);
  return handoff;
}
