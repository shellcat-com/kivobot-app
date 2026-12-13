import { Badge, Button, Dialog, Input } from "@kivobot/ui";
import { Check, Plus, TerminalSquare } from "lucide-react";
import { type FormEvent, type ReactNode, useEffect, useId, useState } from "react";
import { call } from "../../client/rpc";
import { t } from "../../copy/en";
import { useConnectionStatus, useConnections } from "../../hooks";
import { BUILD_PRESETS, presetOf, splitArgs } from "./install";
import { ProviderIcon } from "./ProviderRow";
import { UNTESTED_PRESETS } from "./status";

function errorText(e: unknown): string {
  return t("connections.add.failed", { reason: e instanceof Error ? e.message : String(e) });
}

function FormField(props: {
  label: string;
  help?: string;
  children: (ids: { id: string; helpId: string | undefined }) => ReactNode;
}) {
  const id = useId();
  const helpId = props.help ? `${id}-help` : undefined;
  return (
    <div className="flex flex-col gap-1">
      <label htmlFor={id} className="text-small font-medium">
        {props.label}
      </label>
      {props.children({ id, helpId })}
      {props.help ? (
        <span id={helpId} className="text-small text-muted">
          {props.help}
        </span>
      ) : null}
    </div>
  );
}

/** A custom ACP agent: name, program, arguments, working folder (T40). */
function CustomAgentForm(props: {
  offline: boolean;
  onBack: () => void;
  onAdded: (id: string) => void;
}) {
  const [name, setName] = useState("");
  const [command, setCommand] = useState("");
  const [args, setArgs] = useState("");
  const [folder, setFolder] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const submit = async (e: FormEvent) => {
    e.preventDefault();
    setBusy(true);
    setError(null);
    try {
      const added = await call("connections.add", {
        preset: "custom",
        custom: {
          name: name.trim(),
          command: command.trim(),
          args: splitArgs(args),
          workingFolder: folder.trim() === "" ? null : folder.trim(),
        },
      });
      props.onAdded(added.id);
    } catch (err) {
      setError(errorText(err));
    } finally {
      setBusy(false);
    }
  };

  return (
    <form
      className="flex flex-col gap-4"
      onSubmit={(e) => void submit(e)}
      data-testid="custom-agent-form"
    >
      <p className="text-small text-muted">{t("providerSetup.custom.help")}</p>
      <FormField label={t("providerSetup.custom.name")}>
        {({ id }) => (
          <Input
            id={id}
            value={name}
            maxLength={60}
            placeholder={t("providerSetup.custom.namePlaceholder")}
            onChange={(e) => setName(e.target.value)}
            data-testid="custom-name"
          />
        )}
      </FormField>
      <FormField
        label={t("providerSetup.custom.command")}
        help={t("providerSetup.custom.commandHelp")}
      >
        {({ id, helpId }) => (
          <Input
            id={id}
            aria-describedby={helpId}
            value={command}
            spellCheck={false}
            placeholder={t("providerSetup.custom.commandPlaceholder")}
            onChange={(e) => setCommand(e.target.value)}
            className="font-code text-code"
            data-testid="custom-command"
          />
        )}
      </FormField>
      <FormField label={t("providerSetup.custom.args")} help={t("providerSetup.custom.argsHelp")}>
        {({ id, helpId }) => (
          <Input
            id={id}
            aria-describedby={helpId}
            value={args}
            spellCheck={false}
            placeholder={t("providerSetup.custom.argsPlaceholder")}
            onChange={(e) => setArgs(e.target.value)}
            className="font-code text-code"
            data-testid="custom-args"
          />
        )}
      </FormField>
      <FormField
        label={t("providerSetup.custom.folder")}
        help={t("providerSetup.custom.folderHelp")}
      >
        {({ id, helpId }) => (
          <Input
            id={id}
            aria-describedby={helpId}
            value={folder}
            spellCheck={false}
            placeholder={t("providerSetup.custom.folderPlaceholder")}
            onChange={(e) => setFolder(e.target.value)}
            className="font-code text-code"
            data-testid="custom-folder"
          />
        )}
      </FormField>
      <p className="text-small text-muted">{t("providerSetup.custom.untested")}</p>
      {error ? (
        <p role="alert" className="text-small text-danger">
          {error}
        </p>
      ) : null}
      <div className="flex justify-end gap-2">
        <Button variant="secondary" type="button" onClick={props.onBack}>
          {t("providerSetup.custom.back")}
        </Button>
        <Button
          variant="primary"
          type="submit"
          busy={busy}
          disabled={props.offline || !name.trim() || !command.trim()}
          disabledReason={props.offline ? t("connections.needsDaemon") : undefined}
          data-testid="custom-submit"
        >
          {t("providerSetup.custom.submit")}
        </Button>
      </div>
    </form>
  );
}

/**
 * Add provider: the providers this build knows, then a custom agent. One that is already in
 * the list says so. Adding one calls `connections.add` and the daemon checks it at once.
 */
export function AddProviderDialog(props: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  onAdded?: (id: string) => void;
  /** Open straight on the custom agent form. */
  startCustom?: boolean;
}) {
  const { connections } = useConnections();
  const { connection } = useConnectionStatus();
  const [busy, setBusy] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [custom, setCustom] = useState(false);
  const present = new Set(connections.map(presetOf));
  const offline = connection !== "open";

  useEffect(() => {
    if (props.open) {
      setCustom(props.startCustom ?? false);
      setError(null);
    }
  }, [props.open, props.startCustom]);

  const added = (id: string) => {
    props.onAdded?.(id);
    props.onOpenChange(false);
  };

  return (
    <Dialog
      open={props.open}
      onOpenChange={props.onOpenChange}
      title={custom ? t("providerSetup.custom.title") : t("connections.add.title")}
      description={custom ? undefined : t("connections.add.description")}
      closeLabel={t("connections.close")}
    >
      {custom ? (
        <CustomAgentForm offline={offline} onBack={() => setCustom(false)} onAdded={added} />
      ) : (
        <>
          <ul className="flex flex-col gap-1" data-testid="add-provider-list">
            {BUILD_PRESETS.map((p) => {
              const inList = present.has(p.preset);
              return (
                <li
                  key={p.preset}
                  className="flex min-h-12 items-center gap-3 rounded-card bg-surface-2 px-3 py-2"
                >
                  <ProviderIcon />
                  <span className="flex min-w-0 flex-1 flex-wrap items-baseline gap-x-2">
                    <span className="text-body font-medium">{p.label}</span>
                    {UNTESTED_PRESETS.includes(p.preset) ? (
                      <Badge className="font-normal">{t("connections.untested")}</Badge>
                    ) : null}
                  </span>
                  {inList ? (
                    <span className="inline-flex items-center gap-1 text-small text-muted">
                      <Check className="size-4" strokeWidth={1.5} aria-hidden="true" />
                      {t("connections.add.inList")}
                    </span>
                  ) : (
                    <Button
                      variant="secondary"
                      busy={busy === p.preset}
                      disabled={offline}
                      disabledReason={t("connections.needsDaemon")}
                      onClick={async () => {
                        setBusy(p.preset);
                        setError(null);
                        try {
                          const row = await call("connections.add", { preset: p.preset });
                          added(row.id);
                        } catch (e) {
                          setError(errorText(e));
                        } finally {
                          setBusy(null);
                        }
                      }}
                    >
                      {t("connections.add.submit", { provider: p.label })}
                    </Button>
                  )}
                </li>
              );
            })}
            <li className="flex min-h-12 items-center gap-3 rounded-card bg-surface-2 px-3 py-2">
              <TerminalSquare
                className="size-5 shrink-0 text-muted"
                strokeWidth={1.5}
                aria-hidden="true"
              />
              <span className="flex min-w-0 flex-1 flex-col">
                <span className="text-body font-medium">{t("providerSetup.custom.title")}</span>
                <span className="text-small text-muted">{t("providerSetup.custom.help")}</span>
              </span>
              <Button
                variant="secondary"
                icon={<Plus className="size-4" strokeWidth={1.5} aria-hidden="true" />}
                disabled={offline}
                disabledReason={t("connections.needsDaemon")}
                onClick={() => setCustom(true)}
                data-testid="add-custom-agent"
              >
                {t("providerSetup.custom.open")}
              </Button>
            </li>
          </ul>
          {BUILD_PRESETS.every((p) => present.has(p.preset)) ? (
            <p className="text-small text-muted">{t("connections.add.allThere")}</p>
          ) : null}
          {error ? (
            <p role="alert" className="text-small text-danger">
              {error}
            </p>
          ) : null}
        </>
      )}
    </Dialog>
  );
}
