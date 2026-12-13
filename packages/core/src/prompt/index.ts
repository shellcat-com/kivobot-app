// @kivobot/core/prompt: the bot's standing instructions and the context block of each turn
// (master plan 4.12).

export {
  buildTurnContext,
  formatContextTime,
  type MemoryChange,
  type TurnTrigger,
} from "./context";
export { fileMemorySource } from "./files";
export {
  buildInstructions,
  capMemory,
  type InstructionOptions,
  KIVOBOT_TOOL_LINES,
  MEMORY_PROMPT_CAP,
  type MemoryFiles,
  type PromptUser,
  type TeamMember,
  type ToolLine,
} from "./instructions";
export {
  botHomePath,
  botMemoryPath,
  EMPTY_MEMORY,
  type MemorySource,
  starterMemory,
  userMemoryPath,
} from "./memory";
