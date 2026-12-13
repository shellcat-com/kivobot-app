import { Button, IconButton, Skeleton } from "@kivobot/ui";
import { ChevronLeft, Plus } from "lucide-react";
import { t } from "../../copy/en";
import { useBot, useConnectionStatus } from "../../hooks";
import { BotHeaderPill, BotIssueLine } from "../bots/BotHeaderPill";
import { ChatView } from "../chat";
import { useSlot } from "./slots";
import { shell, useShell } from "./store";

/**
 * The chat column: the bot's header, then the chat. The chat feature (T08) mounts through
 * the `chat` slot; without it the plain chat from features/chat renders here.
 */
export function ChatArea(props: { botId: string | null; showBack: boolean }) {
  const bot = useBot(props.botId);
  const Chat = useSlot("chat") ?? ChatView;
  const Panel = useSlot("panel");
  const panelOpen = useShell((s) => s.panelOpen);
  const { connection } = useConnectionStatus();

  if (!bot) {
    return (
      <div
        className="m-auto flex max-w-80 flex-col items-center gap-3 p-6 text-center"
        data-testid="chat-empty"
      >
        <p className="text-body text-muted">{t("shell.pickBot")}</p>
        <Button
          variant="secondary"
          icon={<Plus className="size-4" strokeWidth={1.5} aria-hidden="true" />}
          disabled={connection !== "open"}
          disabledReason={t("shell.needsDaemon")}
          onClick={() => shell().setCreateBot(true)}
        >
          {t("shell.newBot")}
        </Button>
      </div>
    );
  }

  const header = (
    <div className="flex w-full shrink-0 flex-col gap-2 px-4 pt-3 pb-2">
      {/* The chat's heading for screen readers; its cards are headed one level down. */}
      <h2 className="sr-only">{t("chat.transcriptLabel", { name: bot.name })}</h2>
      <div className="relative flex min-h-(--control-height) items-center justify-center">
        {props.showBack ? (
          <div className="absolute left-0">
            <IconButton
              label={t("shell.back")}
              noTooltip
              onClick={() => shell().back()}
              data-testid="back-to-roster"
            >
              <ChevronLeft className="size-5" strokeWidth={1.5} aria-hidden="true" />
            </IconButton>
          </div>
        ) : null}
        <div className={props.showBack ? "max-w-[calc(100%-var(--space-12)*2)]" : "max-w-full"}>
          <BotHeaderPill
            bot={bot}
            panelOpen={panelOpen}
            onOpenPanel={Panel ? () => shell().togglePanel() : undefined}
          />
        </div>
      </div>
      <BotIssueLine bot={bot} />
    </div>
  );

  return (
    <div className="flex min-h-0 flex-1 flex-col" data-testid="chat-area" data-bot-id={bot.id}>
      <Chat
        key={bot.id}
        botId={bot.id}
        header={header}
        onSwitchProvider={(id) => switchProvider(id, Panel !== undefined)}
        onOpenProviders={() => shell().openSettings("providers")}
      />
    </div>
  );
}

/**
 * "Switch provider" from the chat: the bot's "Runs on" in its details panel (T13). Until
 * the panel is there, Providers in Settings.
 */
export function switchProvider(botId: string, hasPanel: boolean): void {
  if (hasPanel) {
    shell().openBot(botId);
    shell().openPanel("runsOn");
  } else {
    shell().openSettings("providers");
  }
}

/** The chat column's shape while the first snapshot loads. */
export function ChatSkeleton() {
  return (
    <div
      className="mx-auto flex w-full max-w-(--chat-width) flex-1 flex-col gap-4 p-6"
      aria-hidden="true"
    >
      <Skeleton className="mx-auto h-8 w-48 rounded-full" />
      <Skeleton className="h-16 w-3/4" />
      <Skeleton className="ml-auto h-10 w-1/2" />
      <Skeleton className="h-24 w-4/5" />
      <div className="flex-1" />
      <Skeleton className="h-(--control-height-lg)" />
    </div>
  );
}
