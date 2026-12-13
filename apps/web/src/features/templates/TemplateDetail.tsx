import type { Avatar, BotTemplate, Connection } from "@kivobot/contracts";
import { Badge, BotAvatar, Button, Input, ScrollArea, Select } from "@kivobot/ui";
import { useEffect, useId, useMemo, useState } from "react";
import { t } from "../../copy/en";
import { useAppStore } from "../../hooks";
import { AvatarPicker } from "../bots/AvatarPicker";
import { checkNewBot } from "../bots/validate";
import {
  bestReady,
  notReadyReason,
  providerName,
  providerOrder,
  strongReady,
} from "../connections/status";
import { startingConnection } from "../settings/newBotStart";
import { oneAtATime } from "./oneAtATime";
import { scheduleWords } from "./schedule";

export interface CreateFromTemplate {
  name: string;
  avatar: Avatar;
  connectionId: string;
}

/**
 * What one template is and does, before the user makes a bot from it (master plan 8.8):
 * the job, three example requests, the routines (off), the model note, a name and look
 * filled in from the template, "Runs on", and Create bot.
 */
export function TemplateDetail(props: {
  template: BotTemplate;
  connections: Connection[];
  online: boolean;
  /** Makes the bot. Rejects with an Error whose message is shown above the buttons. */
  onCreate: (input: CreateFromTemplate) => Promise<void>;
  onBack: () => void;
  onOpenProviders: () => void;
  animate?: boolean;
}) {
  const { template } = props;
  const nameId = useId();
  const nameErrorId = useId();
  const runsOnId = useId();
  const ordered = useMemo(() => [...props.connections].sort(providerOrder), [props.connections]);
  const [name, setName] = useState(template.name);
  const [touched, setTouched] = useState(false);
  const [avatar, setAvatar] = useState<Avatar>(template.avatar);
  const [lookOpen, setLookOpen] = useState(false);
  // The provider from Settings, New bots, while it is ready (T35).
  const newBotDefaults = useAppStore((s) => s.settings?.newBotDefaults);
  // M2, T52b: a job that needs a strong model starts on Claude Code, else Codex, when ready.
  const [connectionId, setConnectionId] = useState<string | null>(
    () =>
      (template.strongModel ? strongReady(ordered) : null)?.id ??
      startingConnection(ordered, newBotDefaults)?.id ??
      null,
  );
  const [busy, setBusy] = useState(false);
  // Why the server could not make the bot. It is not a fault of the name, so it has its own line.
  const [error, setError] = useState<string | null>(null);
  const [runOne] = useState(oneAtATime);

  // A provider that stops being ready is no longer chosen, as in the create-bot dialog.
  const chosen = ordered.find((c) => c.id === connectionId) ?? null;
  useEffect(() => {
    if (chosen && notReadyReason(chosen) !== null) setConnectionId(bestReady(ordered)?.id ?? null);
    else if (!chosen && connectionId === null) setConnectionId(bestReady(ordered)?.id ?? null);
  }, [chosen, connectionId, ordered]);

  const check = checkNewBot({ name, connectionId, connections: ordered, online: props.online });
  const fieldError = touched ? check.nameError : null;
  const anyReady = bestReady(ordered) !== null;

  async function create() {
    setTouched(true);
    if (!check.ok || !connectionId) return;
    // A second Enter while the first create is still on its way does nothing.
    await runOne(async () => {
      setBusy(true);
      setError(null);
      try {
        await props.onCreate({ name: name.trim(), avatar, connectionId });
      } catch (e) {
        setError(
          t("templates.detail.failed", { reason: e instanceof Error ? e.message : String(e) }),
        );
      } finally {
        setBusy(false);
      }
    });
  }

  return (
    <>
      <ScrollArea className="min-h-0 flex-1" label={template.name}>
        <form
          className="flex flex-col gap-5 pb-2"
          onSubmit={(e) => {
            e.preventDefault();
            void create();
          }}
          data-testid="template-detail"
        >
          <div className="flex items-start gap-4">
            <BotAvatar
              shape={avatar.shape}
              color={avatar.color}
              size={64}
              animate={props.animate ?? false}
            />
            <div className="flex min-w-0 flex-1 flex-col gap-1">
              <label htmlFor={nameId} className="text-small font-medium">
                {t("templates.detail.nameLabel")}
              </label>
              <Input
                id={nameId}
                value={name}
                autoFocus
                maxLength={80}
                invalid={fieldError !== null}
                aria-describedby={fieldError ? nameErrorId : undefined}
                onChange={(e) => {
                  setName(e.target.value);
                  setError(null);
                }}
                onBlur={() => setTouched(true)}
                data-testid="template-name"
              />
              {fieldError ? (
                <p id={nameErrorId} className="text-small text-danger">
                  {fieldError}
                </p>
              ) : null}
              <div>
                <Button
                  variant="text"
                  className="-ml-3"
                  aria-expanded={lookOpen}
                  onClick={() => setLookOpen((v) => !v)}
                  data-testid="template-look-toggle"
                >
                  {lookOpen ? t("templates.detail.doneLook") : t("templates.detail.changeLook")}
                </Button>
              </div>
            </div>
          </div>
          {lookOpen ? <AvatarPicker value={avatar} onChange={setAvatar} /> : null}

          <div className="flex flex-col gap-1">
            <label htmlFor={runsOnId} className="text-small font-medium">
              {t("templates.detail.runsOn")}
            </label>
            {ordered.length > 0 ? (
              <Select
                id={runsOnId}
                value={connectionId ?? undefined}
                onValueChange={setConnectionId}
                placeholder={t("templates.detail.pickProvider")}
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
                {t("templates.detail.noProvider")}
                <button
                  type="button"
                  className="font-medium text-fg underline underline-offset-2"
                  onClick={props.onOpenProviders}
                >
                  {t("templates.detail.openProviders")}
                </button>
              </p>
            ) : null}
          </div>

          <section className="flex flex-col gap-1" aria-labelledby={`${nameId}-what`}>
            <h3 id={`${nameId}-what`} className="text-small font-medium text-muted">
              {t("templates.detail.whatItDoes")}
            </h3>
            <p>{template.description}</p>
          </section>

          <section className="flex flex-col gap-1" aria-labelledby={`${nameId}-ask`}>
            <h3 id={`${nameId}-ask`} className="text-small font-medium text-muted">
              {t("templates.detail.tryAsking")}
            </h3>
            <ul className="flex flex-col gap-1">
              {template.examples.map((example) => (
                <li key={example} className="rounded-control bg-surface-2 px-3 py-2 text-small">
                  {example}
                </li>
              ))}
            </ul>
          </section>

          {template.routines.length > 0 ? (
            <section className="flex flex-col gap-1" aria-labelledby={`${nameId}-routines`}>
              <h3 id={`${nameId}-routines`} className="text-small font-medium text-muted">
                {t("templates.detail.routines")}
              </h3>
              <ul className="flex flex-col gap-2" data-testid="template-routines">
                {template.routines.map((routine) => (
                  <li
                    key={routine.name}
                    className="flex flex-wrap items-center justify-between gap-x-3 gap-y-1"
                  >
                    <span className="flex flex-col">
                      <span className="font-medium">{routine.name}</span>
                      <span className="text-small text-muted">{scheduleWords(routine.cron)}</span>
                    </span>
                    <Badge tone="neutral">{t("templates.detail.routineOff")}</Badge>
                  </li>
                ))}
              </ul>
            </section>
          ) : null}

          <section className="flex flex-col gap-1" aria-labelledby={`${nameId}-model`}>
            <h3 id={`${nameId}-model`} className="text-small font-medium text-muted">
              {t("templates.detail.model")}
            </h3>
            <p>{template.modelNote}</p>
          </section>

          <p className="text-small text-muted">
            {t("templates.detail.firstMessage", { name: name.trim() || template.name })}
          </p>
        </form>
      </ScrollArea>
      {error ? (
        <p role="alert" className="pt-2 text-small text-danger" data-testid="template-create-error">
          {error}
        </p>
      ) : null}
      <div className="flex justify-end gap-2 pt-2">
        <Button variant="secondary" onClick={props.onBack} data-testid="template-back">
          {t("templates.detail.back")}
        </Button>
        <Button
          variant="primary"
          busy={busy}
          disabled={!check.ok}
          disabledReason={check.blocked ?? undefined}
          onClick={() => void create()}
          data-testid="template-create"
        >
          {t("templates.detail.create")}
        </Button>
      </div>
    </>
  );
}
