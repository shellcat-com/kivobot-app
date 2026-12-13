import type { Bot, Connection, Run } from "@kivobot/contracts";
import { t } from "../../copy/en";
import { useAppStore } from "../../hooks";
import {
  isStartErrorCode,
  notReadyReason,
  providerName,
  type StartErrorCode,
  startErrorText,
} from "../connections/status";

/** The bot's newest run this page knows of. */
export function useLastRun(botId: string | null): Run | null {
  return useAppStore((s) => {
    if (botId === null) return null;
    let last: Run | null = null;
    for (const run of Object.values(s.runs)) {
      if (run.botId !== botId || run.parentRunId !== null) continue;
      if (!last || run.queuedAt > last.queuedAt) last = run;
    }
    return last;
  });
}

export interface BotIssue {
  text: string;
  /** Open Providers would help. */
  providers: boolean;
}

const PROVIDER_FIXES: StartErrorCode[] = ["needs_sign_in", "protocol_version"];

/**
 * What stops this bot from working, in plain words, or null. The provider's own state comes
 * first; then why the last run could not start.
 */
export function botIssue(
  bot: Bot,
  connection: Connection | null,
  lastRun: Run | null,
): BotIssue | null {
  if (!connection) return { text: t("bots.issue.noProvider", { name: bot.name }), providers: true };
  const provider = providerName(connection);
  if (!connection.enabled) {
    return { text: t("bots.issue.providerOff", { provider, name: bot.name }), providers: true };
  }
  const reason = notReadyReason(connection);
  if (reason)
    return { text: t("bots.issue.providerNotReady", { provider, reason }), providers: true };
  const code = lastRun?.status === "failed" ? lastRun.error?.code : null;
  if (code && isStartErrorCode(code)) {
    return {
      text: startErrorText(code, provider) ?? code,
      providers: PROVIDER_FIXES.includes(code),
    };
  }
  return null;
}
