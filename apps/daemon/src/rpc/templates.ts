import { MemoryService } from "@kivobot/core/memory";
import { skillsOf } from "@kivobot/core/skills";
import { createBotFromTemplate, listTemplates } from "@kivobot/core/templates";
import type { HandlerMap } from "./types";

// templates.list and bots.createFromTemplate (master plan 4.15 and 6.2). Creation uses the
// bot, memory, and store services of core and adds no storage of its own.

export const handlers: HandlerMap = {
  "templates.list": () => ({ templates: listTemplates() }),
  "bots.createFromTemplate": (params, ctx) => {
    const { runtime, config } = ctx;
    return createBotFromTemplate(
      {
        store: runtime.store,
        hub: runtime.hub,
        clock: runtime.clock,
        bots: runtime.bots,
        orchestrator: runtime.orchestrator,
        memory: new MemoryService({
          dataDir: config.dataDir,
          store: runtime.store,
          hub: runtime.hub,
          clock: runtime.clock,
          settings: () => runtime.settings(),
          log: runtime.log,
        }),
        dataDir: config.dataDir,
        timeZone: runtime.settings().timeZone,
        hasSkill: (id) => skillsOf(runtime)?.library.has(id) ?? false,
      },
      params,
    );
  },
};
