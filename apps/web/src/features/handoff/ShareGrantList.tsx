import type { Bot, ShareGrant } from "@kivobot/contracts";
import { BotAvatar, Button, Skeleton } from "@kivobot/ui";
import { useCallback, useEffect, useMemo, useState } from "react";
import { useShallow } from "zustand/react/shallow";
import { call } from "../../client/rpc";
import { t } from "../../copy/en";
import { useAppStore, useBots } from "../../hooks";
import { whenText } from "../menus/format";
import type { DetailsSlotProps } from "../panels/store";

// "Shared with" in the details panel (master plan 4.18): who may read this bot's chat, and
// whose chat this bot may read, each until a set time, with End.

function reason(e: unknown): string {
  return e instanceof Error ? e.message : String(e);
}

/** Live grants that involve the bot, soonest to end first. */
export function grantsFor(grants: ShareGrant[], botId: string, now: number): ShareGrant[] {
  return grants
    .filter((g) => g.readerBotId === botId || g.sourceBotId === botId)
    .filter((g) => Date.parse(g.expiresAt) > now)
    .sort((a, b) => a.expiresAt.localeCompare(b.expiresAt));
}

export function ShareGrantList({ bot, readOnly }: DetailsSlotProps) {
  const { byId } = useBots();
  // Changes to this bot's grants arrive as events; each one loads the list again.
  const eventKey = useAppStore(
    useShallow((s) =>
      Object.values(s.grants)
        .filter((g) => g.readerBotId === bot.id || g.sourceBotId === bot.id)
        .map((g) => g.id)
        .sort(),
    ),
  ).join(",");
  const [grants, setGrants] = useState<ShareGrant[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [ending, setEnding] = useState<string | null>(null);

  const load = useCallback(async () => {
    try {
      const result = await call("shares.list", { botId: bot.id });
      setGrants(result.grants);
      setError(null);
    } catch (e) {
      setError(t("handoff.shares.couldNotLoad", { reason: reason(e) }));
    }
  }, [bot.id]);

  useEffect(() => {
    void eventKey;
    void load();
  }, [load, eventKey]);

  const now = Date.now();
  const live = useMemo(() => grantsFor(grants ?? [], bot.id, now), [grants, bot.id, now]);

  const end = async (grant: ShareGrant) => {
    setEnding(grant.id);
    try {
      await call("shares.revoke", { id: grant.id });
      setGrants((list) => (list ?? []).filter((g) => g.id !== grant.id));
    } catch (e) {
      setError(t("handoff.shares.couldNotEnd", { reason: reason(e) }));
    } finally {
      setEnding(null);
    }
  };

  if (grants === null && error === null) {
    return (
      <div aria-busy="true" className="flex flex-col gap-2">
        <span className="sr-only">{t("handoff.shares.loading")}</span>
        <Skeleton className="h-8" />
      </div>
    );
  }

  return (
    <div className="flex flex-col gap-2" data-testid="share-grants">
      {error ? (
        <p role="alert" className="flex flex-wrap items-center gap-2 text-small text-danger">
          {error}
          <Button variant="text" onClick={() => void load()}>
            {t("handoff.shares.retry")}
          </Button>
        </p>
      ) : null}
      {live.length === 0 && !error ? (
        <p className="text-small text-muted">{t("handoff.shares.empty")}</p>
      ) : (
        <ul className="flex flex-col gap-1">
          {live.map((grant) => (
            <GrantRow
              key={grant.id}
              grant={grant}
              bot={bot}
              other={byId[grant.readerBotId === bot.id ? grant.sourceBotId : grant.readerBotId]}
              busy={ending === grant.id}
              readOnly={readOnly}
              onEnd={() => void end(grant)}
            />
          ))}
        </ul>
      )}
    </div>
  );
}

function GrantRow(props: {
  grant: ShareGrant;
  bot: Bot;
  other: Bot | undefined;
  busy: boolean;
  readOnly: boolean;
  onEnd: () => void;
}) {
  const { grant, other } = props;
  const name = other?.name ?? t("handoff.note.unknownBot");
  const readsThis = grant.sourceBotId === props.bot.id;
  const what = readsThis
    ? t("handoff.shares.readsThis", { name })
    : t("handoff.shares.readsOther", { name });
  return (
    <li
      data-testid="share-grant"
      className="flex min-h-(--control-height-lg) items-center gap-3 [--avatar-ring:var(--surface-1)]"
    >
      {other ? (
        <BotAvatar
          shape={other.avatar.shape}
          color={other.avatar.color}
          size={24}
          animate={false}
        />
      ) : null}
      <span className="flex min-w-0 flex-1 flex-col">
        <span className="truncate text-body">{what}</span>
        <span className="truncate text-caption text-muted">
          {t("handoff.shares.until", {
            when: whenText(new Date(grant.expiresAt)),
            reason: t(`handoff.shares.reason.${grant.reason}`),
          })}
        </span>
      </span>
      <Button
        variant="secondary"
        busy={props.busy}
        disabled={props.readOnly}
        onClick={props.onEnd}
        aria-label={t("handoff.shares.endLabel", { what })}
      >
        {t("handoff.shares.end")}
      </Button>
    </li>
  );
}
