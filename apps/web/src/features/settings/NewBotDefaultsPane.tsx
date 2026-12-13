import {
  type Connection,
  DEFAULT_NEW_BOT,
  type ModelInfo,
  type NewBotDefaults,
  type PermissionMode,
} from "@kivobot/contracts";
import { Select, Switch } from "@kivobot/ui";
import { useEffect, useMemo, useState } from "react";
import { call } from "../../client/rpc";
import { t } from "../../copy/en";
import { useConnectionStatus, useConnections } from "../../hooks";
import { notReadyReason, providerName, providerOrder } from "../connections/status";
import { defaultModeOptions } from "./GeneralPane";
import { SaveError } from "./SaveError";
import { SettingsGroupCard, SettingsRow } from "./SettingsRow";
import { useSave } from "./useSave";

/** Row titles, for the search box. */
export const NEW_BOT_ROWS = [
  t("newBotDefaults.mode"),
  t("newBotDefaults.provider"),
  t("newBotDefaults.model"),
  t("newBotDefaults.helpers"),
];

/** Select values for "no choice": Radix refuses an empty value. */
const BEST = "__best";
const PROGRAM_DEFAULT = "__default";

function useDefaults() {
  const s = useSave();
  const value = s.settings?.newBotDefaults ?? DEFAULT_NEW_BOT;
  const save = (patch: Partial<NewBotDefaults>) => void s.save({ newBotDefaults: patch });
  return { s, value, save };
}

function ModeRow() {
  const { s, value, save } = useDefaults();
  return (
    <SettingsRow
      title={t("newBotDefaults.mode")}
      help={t("newBotDefaults.modeHelp")}
      changed={!s.readOnly && value.mode !== DEFAULT_NEW_BOT.mode}
      onReset={() => save({ mode: DEFAULT_NEW_BOT.mode })}
      below={<SaveError error={s.error} onRetry={() => void s.retry()} />}
    >
      {({ controlId }) => (
        <Select
          id={controlId}
          value={value.mode}
          disabled={s.readOnly}
          onValueChange={(mode) => save({ mode: mode as PermissionMode })}
          options={defaultModeOptions()}
          className="w-56!"
        />
      )}
    </SettingsRow>
  );
}

function ProviderRow(props: { connections: Connection[] }) {
  const { s, value, save } = useDefaults();
  const options = [
    { value: BEST, label: t("newBotDefaults.bestReady") },
    ...props.connections.map((c) => ({
      value: c.id,
      label:
        notReadyReason(c) === null
          ? providerName(c)
          : t("newBotDefaults.notReady", { name: providerName(c) }),
    })),
  ];
  return (
    <SettingsRow
      title={t("newBotDefaults.provider")}
      help={t("newBotDefaults.providerHelp")}
      changed={!s.readOnly && value.connectionId !== null}
      onReset={() => save({ connectionId: null, model: null })}
      below={<SaveError error={s.error} onRetry={() => void s.retry()} />}
    >
      {({ controlId }) => (
        <Select
          id={controlId}
          value={value.connectionId ?? BEST}
          disabled={s.readOnly}
          onValueChange={(id) =>
            // A model belongs to one provider, so a new provider starts on its default.
            save({ connectionId: id === BEST ? null : id, model: null })
          }
          options={options}
          className="w-56!"
        />
      )}
    </SettingsRow>
  );
}

function ModelRow() {
  const { s, value, save } = useDefaults();
  const { connection } = useConnectionStatus();
  const connectionId = value.connectionId;
  const [models, setModels] = useState<ModelInfo[] | null>(null);
  const [failed, setFailed] = useState(false);
  useEffect(() => {
    setModels(null);
    setFailed(false);
    if (connectionId === null || connection !== "open") return;
    let live = true;
    call("connections.models", { connectionId }).then(
      (r) => live && setModels(r.models.filter((m) => !m.hidden)),
      () => live && setFailed(true),
    );
    return () => {
      live = false;
    };
  }, [connectionId, connection]);

  const options = useMemo(() => {
    const list = [{ value: PROGRAM_DEFAULT, label: t("newBotDefaults.programDefault") }];
    for (const m of models ?? []) list.push({ value: m.id, label: m.label });
    // The saved model stays listed even while the list loads or no longer has it.
    if (value.model && !list.some((o) => o.value === value.model))
      list.push({ value: value.model, label: value.model });
    return list;
  }, [models, value.model]);

  const help =
    connectionId === null
      ? t("newBotDefaults.pickProviderFirst")
      : failed
        ? t("newBotDefaults.modelsFailed")
        : models === null
          ? t("newBotDefaults.modelsLoading")
          : t("newBotDefaults.modelHelp");
  return (
    <SettingsRow
      title={t("newBotDefaults.model")}
      help={help}
      changed={!s.readOnly && value.model !== null}
      onReset={() => save({ model: null })}
      below={<SaveError error={s.error} onRetry={() => void s.retry()} />}
    >
      {({ controlId }) => (
        <Select
          id={controlId}
          value={value.model ?? PROGRAM_DEFAULT}
          disabled={s.readOnly || connectionId === null}
          onValueChange={(id) => save({ model: id === PROGRAM_DEFAULT ? null : id })}
          options={options}
          className="w-56!"
        />
      )}
    </SettingsRow>
  );
}

function HelpersRow() {
  const { s, value, save } = useDefaults();
  return (
    <SettingsRow
      title={t("newBotDefaults.helpers")}
      help={t("newBotDefaults.helpersHelp")}
      changed={!s.readOnly && value.helpers !== DEFAULT_NEW_BOT.helpers}
      onReset={() => save({ helpers: DEFAULT_NEW_BOT.helpers })}
      below={<SaveError error={s.error} onRetry={() => void s.retry()} />}
    >
      {({ controlId, helpId }) => (
        <Switch
          id={controlId}
          aria-describedby={helpId}
          checked={value.helpers}
          disabled={s.readOnly}
          data-testid="new-bot-helpers"
          onCheckedChange={(helpers) => save({ helpers })}
        />
      )}
    </SettingsRow>
  );
}

/** New bots: the mode, program, model, and helpers a new bot starts with. */
export function NewBotDefaultsPane() {
  const { connections } = useConnections();
  const ordered = useMemo(
    () => connections.filter((c) => c.enabled).sort(providerOrder),
    [connections],
  );
  return (
    <div className="flex flex-col gap-6">
      <SettingsGroupCard title={t("newBotDefaults.title")} help={t("newBotDefaults.help")}>
        <ModeRow />
        <ProviderRow connections={ordered} />
        <ModelRow />
        <HelpersRow />
      </SettingsGroupCard>
    </div>
  );
}
