import type { Connection } from "@kivobot/contracts";
import { BotAvatar, cn } from "@kivobot/ui";
import { t } from "../../copy/en";
import { useSettings } from "../../hooks";
import { useModels } from "../connections/models";
import { notReadyReason, providerName } from "../connections/status";
import { PRIMARY_BOT, primaryModelFor } from "./model";

/** Picks the engine for the primary bot. The best ready one starts chosen (J1). */
export function PrimaryBotSetup(props: {
  connections: Connection[];
  value: string | null;
  onChange: (id: string) => void;
}) {
  const { settings } = useSettings();
  const chosen = props.connections.find((c) => c.id === props.value) ?? null;
  const { models } = useModels(chosen?.preset === "opencode" ? chosen.id : null);
  const freeModel = chosen ? primaryModelFor(chosen, models) : null;
  const freeLabel = models.find((m) => m.id === freeModel)?.label ?? freeModel;
  return (
    <div className="flex flex-col gap-4">
      <div className="flex items-center gap-4 rounded-card bg-surface-2 p-4 [--avatar-ring:var(--surface-2)]">
        <BotAvatar
          shape={PRIMARY_BOT.avatar.shape}
          color={PRIMARY_BOT.avatar.color}
          size={64}
          isPrimary
          animate={settings?.animateAvatars ?? true}
        />
        <div className="flex flex-col gap-0.5">
          <span className="text-section font-semibold">{PRIMARY_BOT.name}</span>
          <span className="text-small text-muted">{t("onboarding.primary.role")}</span>
        </div>
      </div>
      <fieldset className="flex flex-col gap-1">
        <legend className="pb-1 text-small font-medium">{t("onboarding.primary.runsOn")}</legend>
        {props.connections.map((c) => {
          const reason = notReadyReason(c);
          const on = c.id === props.value;
          return (
            <label
              key={c.id}
              className={cn(
                "flex items-center gap-3 rounded-card border px-3 py-2",
                on ? "border-fg bg-surface-3" : "border-border",
                reason ? "opacity-60" : "cursor-pointer hover:bg-surface-2",
              )}
            >
              <input
                type="radio"
                name="primary-engine"
                value={c.id}
                checked={on}
                disabled={reason !== null}
                onChange={() => props.onChange(c.id)}
                className="size-4 accent-(--accent)"
              />
              <span className="flex min-w-0 flex-1 flex-col">
                <span className="text-body font-medium">{providerName(c)}</span>
                {reason ? <span className="text-small text-muted">{reason}</span> : null}
              </span>
            </label>
          );
        })}
      </fieldset>
      {chosen?.preset === "opencode" && freeLabel ? (
        <p className="text-small text-muted">
          {t("onboarding.primary.freeModel", { model: freeLabel })}
        </p>
      ) : null}
    </div>
  );
}
