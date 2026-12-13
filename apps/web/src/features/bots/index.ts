// The bots feature (T09): create, delete, and the bot's header.
// Other features open the dialogs through the shell: `shell().setCreateBot(true)` and
// `shell().openDeleteBot(id)` from features/shell.
export { AvatarPicker } from "./AvatarPicker";
export { surpriseAvatar, unusedAvatar } from "./avatar";
export { BotHeaderPill, BotIssueLine, engineModelLabel } from "./BotHeaderPill";
export { CreateBotDialog } from "./CreateBotDialog";
export { DeleteBotConfirm, DeleteBotDialog } from "./DeleteBotDialog";
export { botIssue, useLastRun } from "./health";
export { checkNewBot } from "./validate";
