import type { Avatar } from "@kivobot/contracts";
import { BotAvatar, Button, Dialog, Input, Select } from "@kivobot/ui";
import { Shuffle } from "lucide-react";
import { useEffect, useId, useMemo, useState } from "react";
import { t } from "../../copy/en";
import { useBots, useConnectionStatus, useConnections, useSettings } from "../../hooks";
import { bestReady, notReadyReason, providerName, providerOrder } from "../connections/status";
import { startingConnection } from "../settings/newBotStart";
import { useSlot } from "../shell/slots";
import { shell, useShell } from "../shell/store";
import { AvatarPicker } from "./AvatarPicker";
import { surpriseAvatar, unusedAvatar } from "./avatar";
import { checkNewBot } from "./validate";

/**
 * New bot (J2, master plan 8.8): a large live preview, the name, the shape grid, the colour
 * row, "Runs on", Surprise me, and "Start from a template" when that feature is there.
 * The job goes in the first message, so nothing else is asked.
 */
export function CreateBotDialog() {
  const open = useShell((s) => s.createBotOpen);
  const setOpen = useShell((s) => s.setCreateBot);
  return open ? <CreateBotForm onClose={() => setOpen(false)} /> : null;
}

function CreateBotForm(props: { onClose: () => void }) {
  const { bots, create } = useBots();
  const { connections } = useConnections();
  const { connection } = useConnectionStatus();
  const { settings } = useSettings();
  const Gallery = useSlot("templateGallery");
  const nameId = useId();
  const errorId = useId();
  const runsOnId = useId();
  const ordered = useMemo(() => [...connections].sort(providerOrder), [connections]);
  const [name, setName] = useState("");
  const [touched, setTouched] = useState(false);
  const [avatar, setAvatar] = useState<Avatar>(() => unusedAvatar(bots));
  // The provider from Settings, New bots, while it is ready (T35). The daemon adds that
  // provider's default model.
  const [connectionId, setConnectionId] = useState<string | null>(
    () => startingConnection(ordered, settings?.newBotDefaults)?.id ?? null,
  );
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [galleryOpen, setGalleryOpen] = useState(false);

  // A provider that stops being ready (switched off, signed out) is no longer chosen.
  const chosen = ordered.find((c) => c.id === connectionId) ?? null;
  useEffect(() => {
    if (chosen && notReadyReason(chosen) !== null) setConnectionId(bestReady(ordered)?.id ?? null);
  }, [chosen, ordered]);

  const check = checkNewBot({
    name,
    connectionId,
    connections: ordered,
    online: connection === "open",
  });
  const anyReady = bestReady(ordered) !== null;

  async function submit() {
    setTouched(true);
    if (!check.ok || !connectionId) return;
    setBusy(true);
    setError(null);
    try {
      const bot = await create({ name: name.trim(), avatar, connectionId });
      props.onClose();
      shell().openBot(bot.id);
    } catch (e) {
      setError(t("bots.create.failed", { reason: e instanceof Error ? e.message : String(e) }));
    } finally {
      setBusy(false);
    }
  }

  const fieldError = error ?? (touched ? check.nameError : null);

  return (
    <Dialog
      open
      onOpenChange={(next) => {
        if (!next) props.onClose();
      }}
      title={t("bots.create.title")}
      closeLabel={t("bots.close")}
      footer={
        <>
          <Button variant="secondary" onClick={props.onClose}>
            {t("bots.cancel")}
          </Button>
          <Button
            variant="primary"
            busy={busy}
            disabled={!check.ok}
            disabledReason={check.blocked ?? undefined}
            onClick={() => void submit()}
            data-testid="create-bot-submit"
          >
            {t("bots.create.submit")}
          </Button>
        </>
      }
    >
      <form
        className="flex flex-col gap-5"
        onSubmit={(e) => {
          e.preventDefault();
          void submit();
        }}
      >
        <div className="flex justify-center py-2" aria-hidden="true">
          <BotAvatar
            shape={avatar.shape}
            color={avatar.color}
            size={96}
            animate={settings?.animateAvatars ?? true}
          />
        </div>
        <div className="flex flex-col gap-1">
          <label htmlFor={nameId} className="sr-only">
            {t("bots.create.nameLabel")}
          </label>
          <Input
            id={nameId}
            value={name}
            autoFocus
            maxLength={80}
            invalid={fieldError !== null}
            aria-describedby={fieldError ? errorId : undefined}
            placeholder={t("bots.create.namePlaceholder")}
            onChange={(e) => {
              setName(e.target.value);
              setError(null);
            }}
            onBlur={() => setTouched(true)}
            className="h-(--control-height-lg) text-center"
            data-testid="create-bot-name"
          />
          {fieldError ? (
            <p id={errorId} className="text-small text-danger">
              {fieldError}
            </p>
          ) : null}
        </div>
        <AvatarPicker value={avatar} onChange={setAvatar} />
        <div className="flex flex-col gap-1">
          <label htmlFor={runsOnId} className="text-small font-medium">
            {t("bots.create.runsOn")}
          </label>
          {ordered.length > 0 ? (
            <Select
              id={runsOnId}
              value={connectionId ?? undefined}
              onValueChange={setConnectionId}
              placeholder={t("bots.create.pickProvider")}
              className="w-full"
              options={ordered.map((c) => {
                const reason = notReadyReason(c);
                return {
                  value: c.id,
                  label: reason ? `${providerName(c)} · ${reason}` : providerName(c),
                  disabled: reason !== null,
                };
              })}
            />
          ) : null}
          {!anyReady ? (
            <p className="flex flex-wrap items-center gap-x-2 text-small text-muted">
              {t("bots.create.noProvider")}
              <button
                type="button"
                className="font-medium text-fg underline underline-offset-2"
                onClick={() => {
                  props.onClose();
                  shell().openSettings("providers");
                }}
              >
                {t("bots.create.openProviders")}
              </button>
            </p>
          ) : null}
        </div>
        <div className="flex flex-wrap items-center justify-between gap-2">
          <Button
            variant="text"
            icon={<Shuffle className="size-4" strokeWidth={1.5} aria-hidden="true" />}
            onClick={() => setAvatar(surpriseAvatar(bots, avatar))}
          >
            {t("bots.create.surprise")}
          </Button>
          {Gallery ? (
            <Button variant="text" onClick={() => setGalleryOpen(true)}>
              {t("bots.create.fromTemplate")}
            </Button>
          ) : null}
        </div>
      </form>
      {Gallery ? (
        <Gallery
          open={galleryOpen}
          onOpenChange={setGalleryOpen}
          onCreated={(botId) => {
            setGalleryOpen(false);
            props.onClose();
            shell().openBot(botId);
          }}
        />
      ) : null}
    </Dialog>
  );
}
