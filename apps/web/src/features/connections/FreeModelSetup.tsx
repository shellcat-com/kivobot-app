import type { Connection, ModelInfo } from "@kivobot/contracts";
import { Button, cn, Dialog } from "@kivobot/ui";
import { Check } from "lucide-react";
import { type ReactNode, useCallback, useEffect, useId, useMemo, useState } from "react";
import { call } from "../../client/rpc";
import { t } from "../../copy/en";
import { isReady, useConnectionStatus, useConnections } from "../../hooks";
import { useSave } from "../settings/useSave";
import { shell } from "../shell/store";
import { CopyCommand } from "./InstallSteps";
import { installInfo } from "./install";
import { useModels } from "./models";
import { connectionErrorText, DEFAULT_FREE_MODEL } from "./status";

// "Set up a free model" (T40): install OpenCode if it is missing, pick one of its free models,
// and make it the start for new bots. KivoBot never installs anything: it shows the command.

const OPENCODE = { kind: "acp", preset: "opencode" } as const;

type Phase = "install" | "model" | "done";

function Step(props: {
  n: number;
  title: string;
  state: "done" | "now" | "later";
  children?: ReactNode;
}) {
  return (
    <li className="flex gap-3" data-testid="free-step" data-state={props.state}>
      <span
        aria-hidden="true"
        className={cn(
          "mt-0.5 flex size-6 shrink-0 items-center justify-center rounded-full text-caption tabular-nums",
          props.state === "done"
            ? "bg-surface-3 text-fg"
            : props.state === "now"
              ? "bg-accent text-ink-on-fill"
              : "bg-surface-2 text-faint",
        )}
      >
        {props.state === "done" ? (
          <Check className="size-3.5" strokeWidth={2} aria-hidden="true" />
        ) : (
          props.n
        )}
      </span>
      <div className="flex min-w-0 flex-1 flex-col gap-2 pb-1">
        <h3
          className={cn(
            "text-body font-semibold",
            props.state === "later" ? "text-faint" : "text-fg",
          )}
        >
          <span className="sr-only">
            {props.state === "done" ? "✓ " : ""}
            {props.n}.{" "}
          </span>
          {props.title}
        </h3>
        {props.children}
      </div>
    </li>
  );
}

/** The free models OpenCode lists, the preferred one first. */
function freeModels(models: ModelInfo[]): ModelInfo[] {
  const free = models.filter((m) => m.tags.includes("free"));
  const rank = (m: ModelInfo) => (m.id === DEFAULT_FREE_MODEL ? 0 : m.isDefault ? 1 : 2);
  return [...free].sort((a, b) => rank(a) - rank(b) || a.label.localeCompare(b.label));
}

function InstallStep(props: { opencode: Connection | null; offline: boolean }) {
  const c = props.opencode;
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const command = installInfo(OPENCODE).command;

  const checkAgain = async () => {
    setBusy(true);
    setError(null);
    try {
      // A removed OpenCode row comes back with connections.add, which checks it at once.
      if (!c) await call("connections.add", { preset: "opencode" });
      else await call("connections.refresh", {});
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    } finally {
      setBusy(false);
    }
  };

  if (c && !c.enabled) {
    return (
      <div className="flex flex-col items-start gap-2">
        <p className="text-small text-muted">{t("providerSetup.free.switchedOff")}</p>
        <Button
          variant="secondary"
          busy={busy}
          disabled={props.offline}
          onClick={async () => {
            setBusy(true);
            setError(null);
            try {
              await call("connections.update", { id: c.id, enabled: true });
            } catch (e) {
              setError(e instanceof Error ? e.message : String(e));
            } finally {
              setBusy(false);
            }
          }}
        >
          {t("providerSetup.free.switchOn")}
        </Button>
        {error ? (
          <p role="alert" className="text-small text-danger">
            {error}
          </p>
        ) : null}
      </div>
    );
  }

  const broken = c !== null && (c.state === "error" || c.state === "needs_sign_in");
  return (
    <div className="flex flex-col gap-2">
      {broken ? (
        <p className="text-small text-muted" role="status">
          {t("providerSetup.free.notWorking", {
            reason: (c && connectionErrorText(c)) ?? "",
          }).trim()}
        </p>
      ) : (
        <>
          <p className="text-small text-muted">{t("providerSetup.free.installHelp")}</p>
          {command ? <CopyCommand command={command} /> : null}
        </>
      )}
      <div className="flex flex-wrap items-center gap-3">
        <Button
          variant="secondary"
          busy={busy || c?.state === "checking"}
          disabled={props.offline}
          disabledReason={t("connections.needsDaemon")}
          onClick={() => void checkAgain()}
          data-testid="free-check-again"
        >
          {t("providerSetup.free.checkAgain")}
        </Button>
        <span className="text-small text-muted" role="status">
          {busy || c?.state === "checking"
            ? t("providerSetup.free.checking")
            : !broken && c?.state === "not_installed"
              ? t("providerSetup.free.notFound")
              : ""}
        </span>
      </div>
      {error ? (
        <p role="alert" className="text-small text-danger">
          {error}
        </p>
      ) : null}
    </div>
  );
}

function ModelStep(props: {
  opencode: Connection;
  chosen: string | null;
  onChoose: (id: string, label: string) => void;
}) {
  const { models, loading, loaded, error, refresh } = useModels(props.opencode.id);
  const free = useMemo(() => freeModels(models), [models]);
  const name = useId();
  const { onChoose, chosen } = props;
  useEffect(() => {
    if (chosen === null && free[0]) onChoose(free[0].id, free[0].label);
  }, [chosen, free, onChoose]);

  if (!loaded || loading) {
    return (
      <p className="text-small text-muted" role="status">
        {t("providerSetup.free.loadingModels")}
      </p>
    );
  }
  if (error || free.length === 0) {
    return (
      <div className="flex flex-col items-start gap-2">
        <p className="text-small text-muted">{t("providerSetup.free.noFree")}</p>
        <Button variant="secondary" onClick={() => void refresh()}>
          {t("providerSetup.free.checkAgain")}
        </Button>
      </div>
    );
  }
  return (
    // A fieldset keeps its content's width unless told otherwise, which spills on a phone.
    <fieldset className="flex min-w-0 flex-col gap-2">
      <legend className="sr-only">{t("providerSetup.free.modelsLabel")}</legend>
      <ul className="flex max-h-56 flex-col gap-1 overflow-y-auto">
        {free.map((m) => (
          <li key={m.id}>
            <label
              className={cn(
                "flex min-h-10 cursor-pointer items-center gap-3 rounded-control px-3 py-2 has-focus-visible:outline-2 has-focus-visible:outline-accent",
                props.chosen === m.id ? "bg-surface-3" : "bg-surface-2 hover:bg-(--hover-wash)",
              )}
              data-testid="free-model"
            >
              <input
                type="radio"
                name={name}
                value={m.id}
                checked={props.chosen === m.id}
                onChange={() => props.onChoose(m.id, m.label)}
                className="size-4 accent-(--accent)"
              />
              <span className="flex min-w-0 flex-1 flex-col">
                <span className="text-body">{m.label}</span>
                <span className="truncate font-code text-code text-faint">{m.id}</span>
              </span>
            </label>
          </li>
        ))}
      </ul>
      <p className="text-small text-muted">{t("providerSetup.free.privacy")}</p>
    </fieldset>
  );
}

/**
 * The dialog. `onOpenChange(false)` closes it. In first run (`onboarding`) the last step only
 * closes it, because first run creates the first bot itself.
 */
export function FreeModelSetup(props: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  context?: "providers" | "onboarding";
}) {
  const { connections } = useConnections();
  const { connection } = useConnectionStatus();
  const offline = connection !== "open";
  const opencode = connections.find((c) => c.kind === "acp" && c.preset === "opencode") ?? null;
  const ready = opencode !== null && isReady(opencode);
  const [chosen, setChosen] = useState<{ id: string; label: string } | null>(null);
  const [saved, setSaved] = useState<string | null>(null);
  const choose = useCallback((id: string, label: string) => setChosen({ id, label }), []);
  const s = useSave();
  const { clear } = s;

  // Start over each time the dialog opens.
  useEffect(() => {
    if (props.open) {
      setSaved(null);
      setChosen(null);
      clear();
    }
  }, [props.open, clear]);

  const phase: Phase = saved ? "done" : ready ? "model" : "install";

  const use = async () => {
    if (!opencode || !chosen || !s.settings) return;
    const ok = await s.save({
      newBotDefaults: { ...s.settings.newBotDefaults, connectionId: opencode.id, model: chosen.id },
    });
    if (ok) setSaved(chosen.label);
  };

  const footer =
    phase === "done" && props.context === "onboarding" ? (
      <Button variant="primary" onClick={() => props.onOpenChange(false)} data-testid="free-close">
        {t("providerSetup.free.close")}
      </Button>
    ) : phase === "done" ? (
      <>
        <Button variant="secondary" onClick={() => props.onOpenChange(false)}>
          {t("providerSetup.free.close")}
        </Button>
        <Button
          variant="primary"
          onClick={() => {
            props.onOpenChange(false);
            shell().closeSettings();
            shell().setCreateBot(true);
          }}
          data-testid="free-create-bot"
        >
          {t("providerSetup.free.createBot")}
        </Button>
      </>
    ) : (
      <Button
        variant="primary"
        busy={s.busy}
        disabled={phase !== "model" || chosen === null || s.readOnly}
        disabledReason={
          phase !== "model" ? t("providerSetup.free.notFound") : t("connections.needsDaemon")
        }
        onClick={() => void use()}
        data-testid="free-use"
      >
        {t("providerSetup.free.use")}
      </Button>
    );

  return (
    <Dialog
      open={props.open}
      onOpenChange={props.onOpenChange}
      title={t("providerSetup.free.title")}
      description={t("providerSetup.free.description")}
      closeLabel={t("providerSetup.free.close")}
      footer={footer}
    >
      <ol className="flex flex-col gap-4" data-testid="free-setup">
        <Step
          n={1}
          title={t("providerSetup.free.stepInstall")}
          state={phase === "install" ? "now" : "done"}
        >
          {phase === "install" ? (
            <InstallStep opencode={opencode} offline={offline} />
          ) : (
            <p className="text-small text-muted">
              {opencode?.version
                ? t("providerSetup.free.found", { version: opencode.version })
                : t("providerSetup.free.foundNoVersion")}
            </p>
          )}
        </Step>
        <Step
          n={2}
          title={t("providerSetup.free.stepModel")}
          state={phase === "model" ? "now" : phase === "done" ? "done" : "later"}
        >
          {phase === "model" && opencode ? (
            <ModelStep opencode={opencode} chosen={chosen?.id ?? null} onChoose={choose} />
          ) : null}
        </Step>
        <Step
          n={3}
          title={t("providerSetup.free.stepUse")}
          state={phase === "done" ? "done" : "later"}
        >
          {phase === "done" ? (
            <p className="text-small text-fg" role="status" data-testid="free-done">
              {t("providerSetup.free.done", { model: saved ?? "" })}
            </p>
          ) : null}
        </Step>
      </ol>
      {s.error ? (
        <p role="alert" className="text-small text-danger">
          {t("providerSetup.free.failed", { reason: s.error })}
        </p>
      ) : null}
    </Dialog>
  );
}
