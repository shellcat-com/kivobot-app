// Group chats (M2, T41): the roster's Groups section, the group chat, and its dialogs. The
// feature registers itself from register.ts; other features may use these.

export { GroupAvatar } from "./GroupAvatar";
export { groupActions, useGroup, useGroupChat, useGroups } from "./hooks";
export {
  goesToText,
  groupOrder,
  groupRowLine,
  isSnoozedNow,
  membersOf,
  recipientsFor,
} from "./logic";
export { openGroupDialog } from "./store";
