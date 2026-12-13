// @kivobot/core/templates: the ten ready-made bots of master plan 4.15 and the code that
// makes a bot from one. A template is data bundled with the app. It holds no login, key,
// chat, or file path.

export {
  type BotFromTemplate,
  buildBotFromTemplate,
  describeCron,
  type RoutineToCreate,
  type TemplateOverrides,
} from "./build";
export { getTemplate, listTemplates } from "./catalog";
export { createBotFromTemplate, type TemplateCreateDeps } from "./create";
