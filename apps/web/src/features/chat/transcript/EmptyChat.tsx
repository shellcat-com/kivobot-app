import type { Bot } from "@kivobot/contracts";
import { BotAvatar, Button } from "@kivobot/ui";
import { t } from "../../../copy/en";

/** The greeting and three starter prompts for a chat with no messages. */
export function EmptyChat(props: {
  bot: Bot;
  animate: boolean;
  disabled: boolean;
  onStart: (text: string) => void;
}) {
  const starters = [t("chat.empty.starter1"), t("chat.empty.starter2"), t("chat.empty.starter3")];
  return (
    <div
      data-testid="chat-empty"
      className="m-auto flex max-w-md flex-col items-center gap-3 px-4 py-12 text-center"
    >
      <BotAvatar
        shape={props.bot.avatar.shape}
        color={props.bot.avatar.color}
        state={props.bot.status.state}
        isPrimary={props.bot.isPrimary}
        size={64}
        animate={props.animate}
      />
      <h2 className="text-section font-semibold">
        {t("chat.empty.title", { name: props.bot.name })}
      </h2>
      <p className="text-small text-muted">{t("chat.empty.body", { name: props.bot.name })}</p>
      <div className="flex flex-col items-center gap-2 pt-2">
        {starters.map((text) => (
          <Button key={text} disabled={props.disabled} onClick={() => props.onStart(text)}>
            {text}
          </Button>
        ))}
      </div>
    </div>
  );
}
