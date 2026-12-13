import { Button, Input } from "@kivobot/ui";
import { ArrowLeft } from "lucide-react";
import { type ReactNode, useEffect, useId, useMemo, useRef, useState } from "react";
import { t } from "../../copy/en";
import { isReady, useBots, useConnectionStatus, useConnections, useSettings } from "../../hooks";
import { loadModels, useModels } from "../connections/models";
import { bestReady, providerOrder } from "../connections/status";
import { EngineCheck } from "./EngineCheck";
import { FIRST_RUN_STEPS, type FirstRunStep, PRIMARY_BOT, primaryModelFor } from "./model";
import { PrimaryBotSetup } from "./PrimaryBotSetup";

/**
 * First run (J1): welcome, the engine check, the user's name, and the primary bot's
 * engine with the best ready one chosen. Finishing creates the primary bot, marks
 * onboarding done, and opens the bot's chat.
 */
export function FirstRun(props: { onDone: (botId: string) => void }) {
  const [step, setStep] = useState<FirstRunStep>("welcome");
  const { settings, save } = useSettings();
  const { bots, create } = useBots();
  const { connections } = useConnections();
  const { connection } = useConnectionStatus();
  const ordered = useMemo(() => [...connections].sort(providerOrder), [connections]);
  const best = bestReady(ordered);
  const [name, setName] = useState(settings?.userName ?? "");
  const [engine, setEngine] = useState<string | null>(best?.id ?? null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const heading = useRef<HTMLHeadingElement>(null);
  const nameId = useId();
  const index = FIRST_RUN_STEPS.indexOf(step);
  const online = connection === "open";
  const chosen = ordered.find((c) => c.id === engine) ?? null;
  const opencode = useModels(chosen?.preset === "opencode" ? chosen.id : null);

  // The best ready engine is chosen until the user picks one, and a chosen one that stops
  // being ready gives way to the next best.
  useEffect(() => {
    if (!chosen || !isReady(chosen)) setEngine(best?.id ?? null);
  }, [chosen, best]);

  // Each step announces itself. Focus goes to the new heading only after the user moved on.
  const moved = useRef(false);
  // biome-ignore lint/correctness/useExhaustiveDependencies: runs when the step changes.
  useEffect(() => {
    if (moved.current) heading.current?.focus();
  }, [step]);
  const go = (next: FirstRunStep) => {
    moved.current = true;
    setError(null);
    setStep(next);
  };

  async function finish() {
    if (!chosen || !isReady(chosen)) return;
    setBusy(true);
    setError(null);
    try {
      const existing = bots.find((b) => b.isPrimary);
      let botId = existing?.id;
      if (!botId) {
        let models = opencode.models;
        if (chosen.preset === "opencode" && !opencode.loaded) models = await loadModels(chosen.id);
        const model = primaryModelFor(chosen, models);
        const bot = await create({
          name: PRIMARY_BOT.name,
          avatar: PRIMARY_BOT.avatar,
          connectionId: chosen.id,
          ...(model === null ? {} : { model }),
          isPrimary: true,
        });
        botId = bot.id;
      }
      await save({ userName: name.trim(), onboardingDone: true });
      props.onDone(botId);
    } catch (e) {
      setError(t("onboarding.failed", { reason: e instanceof Error ? e.message : String(e) }));
    } finally {
      setBusy(false);
    }
  }

  const body: Record<
    FirstRunStep,
    { title: string; lead: string; content?: ReactNode; next: ReactNode }
  > = {
    welcome: {
      title: t("onboarding.welcome.title"),
      lead: t("onboarding.welcome.lead"),
      content: (
        <ul className="flex list-disc flex-col gap-1 pl-5 text-body text-muted">
          <li>{t("onboarding.welcome.point1")}</li>
          <li>{t("onboarding.welcome.point2")}</li>
          <li>{t("onboarding.welcome.point3")}</li>
        </ul>
      ),
      next: (
        <Button
          variant="primary"
          size="lg"
          onClick={() => go("engines")}
          data-testid="first-run-next"
        >
          {t("onboarding.welcome.next")}
        </Button>
      ),
    },
    engines: {
      title: t("onboarding.engines.title"),
      lead: t("onboarding.engines.lead"),
      content: <EngineCheck />,
      next: (
        <Button
          variant="primary"
          size="lg"
          disabled={best === null}
          disabledReason={t("onboarding.engines.needOne")}
          onClick={() => go("name")}
          data-testid="first-run-next"
        >
          {t("onboarding.next")}
        </Button>
      ),
    },
    name: {
      title: t("onboarding.name.title"),
      lead: t("onboarding.name.lead"),
      content: (
        <form
          onSubmit={(e) => {
            e.preventDefault();
            if (name.trim()) go("primary");
          }}
        >
          <label htmlFor={nameId} className="sr-only">
            {t("onboarding.name.label")}
          </label>
          <Input
            id={nameId}
            value={name}
            maxLength={80}
            autoFocus
            placeholder={t("onboarding.name.placeholder")}
            onChange={(e) => setName(e.target.value)}
            className="h-(--control-height-lg)"
            data-testid="first-run-name"
          />
        </form>
      ),
      next: (
        <Button
          variant="primary"
          size="lg"
          disabled={!name.trim()}
          disabledReason={t("onboarding.name.needed")}
          onClick={() => go("primary")}
          data-testid="first-run-next"
        >
          {t("onboarding.next")}
        </Button>
      ),
    },
    primary: {
      title: t("onboarding.primary.title"),
      lead: t("onboarding.primary.lead", { name: name.trim() }),
      content: <PrimaryBotSetup connections={ordered} value={engine} onChange={setEngine} />,
      next: (
        <Button
          variant="primary"
          size="lg"
          busy={busy}
          disabled={!online || !chosen || !isReady(chosen)}
          disabledReason={online ? t("onboarding.engines.needOne") : t("onboarding.offline")}
          onClick={() => void finish()}
          data-testid="first-run-finish"
        >
          {t("onboarding.primary.finish", { bot: PRIMARY_BOT.name })}
        </Button>
      ),
    },
  };
  const current = body[step];

  return (
    <main
      className="flex min-h-full items-start justify-center overflow-y-auto bg-bg px-4 py-12"
      data-testid="first-run"
      data-step={step}
    >
      <div className="flex w-full max-w-(--chat-width) flex-col gap-6 rounded-dialog bg-surface-1 p-6 shadow-1 medium:p-8">
        <div className="flex items-center justify-between gap-2 text-caption text-muted">
          {index > 0 ? (
            <Button
              variant="text"
              icon={<ArrowLeft className="size-4" strokeWidth={1.5} aria-hidden="true" />}
              onClick={() => go(FIRST_RUN_STEPS[index - 1] ?? "welcome")}
              className="-ml-3"
            >
              {t("onboarding.back")}
            </Button>
          ) : (
            <span>{t("shell.appName")}</span>
          )}
          <span className="tabular-nums">
            {t("onboarding.stepOf", { n: index + 1, total: FIRST_RUN_STEPS.length })}
          </span>
        </div>
        <div className="flex flex-col gap-2">
          <h1 ref={heading} tabIndex={-1} className="text-title font-semibold outline-none">
            {current.title}
          </h1>
          <p className="text-body text-muted">{current.lead}</p>
        </div>
        {current.content}
        {error ? (
          <p role="alert" className="text-small text-danger">
            {error}
          </p>
        ) : null}
        <div className="flex justify-end">{current.next}</div>
      </div>
    </main>
  );
}
