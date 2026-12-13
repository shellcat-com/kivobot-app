import type {
  AppInfo,
  Approval,
  Bot,
  Connection,
  CustomTheme,
  Group,
  Item,
  NoticeLevel,
  Question,
  Routine,
  Run,
  Settings,
  ShareGrant,
  UsageSummary,
} from "@kivobot/contracts";
import type { SocketStatus } from "../client/socket";

/**
 * One chat: item ids in chat order, oldest first. A bot's chat is keyed by its id, a group
 * chat by `group:<id>` (M2, T41; see `chatKeyOf`).
 */
export interface ChatState {
  ids: string[];
  /** The newest page has been loaded since the last full sync. */
  loaded: boolean;
  loading: boolean;
  hasMore: boolean;
  error: string | null;
}

export interface Notice {
  id: number;
  level: NoticeLevel;
  text: string;
}

/** Everything the page knows. The daemon can rebuild all of it (master plan 4.1). */
export interface AppState {
  connection: SocketStatus;
  /** The first snapshot has arrived. */
  ready: boolean;
  /** The seq of the last stored event applied. */
  lastSeq: number;
  settings: Settings | null;
  bots: Record<string, Bot>;
  /** Group chats (M2, T41). */
  groups: Record<string, Group>;
  connections: Record<string, Connection>;
  approvals: Record<string, Approval>;
  questions: Record<string, Question>;
  runs: Record<string, Run>;
  items: Record<string, Item>;
  chats: Record<string, ChatState>;
  routines: Record<string, Routine>;
  apps: Record<string, AppInfo>;
  grants: Record<string, ShareGrant>;
  /** Goes up each time a memory file changes, keyed `bot:<id>` or `user`. */
  memoryVersion: Record<string, number>;
  /** Custom themes by id (T27). Filled by themes.list, kept current by theme.changed. */
  customThemes: Record<string, CustomTheme>;
  /** The usage summary (T32). Filled by usage.summary, kept current by usage.updated. */
  usage: UsageSummary | null;
  /** The last `usage.summary` request failed. */
  usageError: boolean;
  notices: Notice[];
}

export function emptyState(): AppState {
  return {
    connection: "connecting",
    ready: false,
    lastSeq: 0,
    settings: null,
    bots: {},
    groups: {},
    connections: {},
    approvals: {},
    questions: {},
    runs: {},
    items: {},
    chats: {},
    routines: {},
    apps: {},
    grants: {},
    memoryVersion: {},
    customThemes: {},
    usage: null,
    usageError: false,
    notices: [],
  };
}

/** The key of a group chat in `chats` (M2, T41). */
export function groupChatKey(groupId: string): string {
  return `group:${groupId}`;
}

/** The chat an item belongs to: its group chat, or its bot's own chat. */
export function chatKeyOf(item: Pick<Item, "botId" | "groupId">): string {
  return item.groupId ? groupChatKey(item.groupId) : item.botId;
}

export function emptyChat(): ChatState {
  return { ids: [], loaded: false, loading: false, hasMore: false, error: null };
}
