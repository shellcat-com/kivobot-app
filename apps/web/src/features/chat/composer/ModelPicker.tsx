import type { Bot, ModelInfo, OtherModelChoice } from "@kivobot/contracts";
import { cn, Dialog, Popover } from "@kivobot/ui";
import { ChevronDown } from "lucide-react";
import { useEffect, useState } from "react";
import { t } from "../../../copy/en";
import { useBots, useConnections } from "../../../hooks";
import { providerName } from "../../connections";
import { ProviderIcon } from "../../connections/ProviderRow";
import { useWidthClass } from "../../shell";
import { OtherModelDialog } from "./OtherModelDialog";
import { useOnceStore } from "./once";
import { type PickedModel, PickerPanel } from "./PickerPanel";
import { billingFor, savedModel } from "./picker";
import { composerApi } from "./store";
import { WORKING_STATES } from "./working";

// The model picker, a pill in the message box's tool row (T33, T47; master plan J7 and J8). A
// model of the bot's own provider changes the model, as before. A model of another provider
// asks once: switch the bot there (Change engine, with a summary of the recent chat), or send
// only the next message there as a one-off helper. A popover that opens upward on a wide
// screen, a bottom sheet below 840 px.

function effortWord(effort: string): string {
  const known = t(`chat.model.efforts.${effort}` as never);
  return known.startsWith("chat.") ? effort : known;
}

function reasonOf(e: unknown): string {
  return e instanceof Error ? e.message : String(e);
}

/** The bot's model, read from its provider's list once, for the label on the trigger. */
function useModelLabel(bot: Bot): string {
  const { models } = useConnections();
  const [list, setList] = useState<ModelInfo[] | null>(null);
  // biome-ignore lint/correctness/useExhaustiveDependencies: read again when the provider changes.
  useEffect(() => {
    let cancelled = false;
    setList(null);
    models(bot.connectionId)
      .then((r) => {
        if (!cancelled) setList(r.models);
      })
      .catch(() => {});
    return () => {
      cancelled = true;
    };
  }, [bot.connectionId]);
  if (bot.model === null) return t("chat.model.defaultModel");
  return list?.find((m) => m.id === bot.model)?.label ?? bot.model;
}

/** The picker's own line under the message box: a switch under way, or why a change failed. */
export interface PickerLine {
  tone: "status" | "alert";
  text: string;
}

export function ModelPicker(props: {
  bot: Bot;
  disabled?: boolean;
  /** Where the picker's line goes. The message box shows it under the box. */
  onLine?: (line: PickerLine | null) => void;
}) {
  const { bot } = props;
  const width = useWidthClass();
  const narrow = width === "narrow";
  const { byId } = useConnections();
  const { update, switchWithSummary } = useBots();
  const setOnce = useOnceStore((s) => s.set);
  const [open, setOpen] = useState(false);
  const [asking, setAsking] = useState<PickedModel | null>(null);
  const [switching, setSwitching] = useState(false);
  const [askError, setAskError] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [status, setStatus] = useState<string | null>(null);
  const working = WORKING_STATES.has(bot.status.state);
  const current = byId[bot.connectionId] ?? null;

  const { onLine } = props;
  useEffect(() => {
    onLine?.(
      status ? { tone: "status", text: status } : error ? { tone: "alert", text: error } : null,
    );
  }, [onLine, status, error]);

  const modelName = useModelLabel(bot);
  const label = bot.effort
    ? `${modelName} · ${t("chat.model.effort", { effort: effortWord(bot.effort) })}`
    : modelName;

  const labelOf = (picked: PickedModel) =>
    picked.model === null ? t("picker.defaultModel") : picked.model.label;

  const askOnce = (picked: PickedModel) => {
    setOnce(bot.id, {
      connectionId: picked.connection.id,
      model: picked.model?.id ?? null,
      effort: picked.effort,
      label: `${labelOf(picked)} · ${providerName(picked.connection)}`,
      billing: billingFor(picked.connection, picked.model),
    });
    // The user chose this, so the message box takes focus for the next message.
    composerApi(bot.id).focus();
  };

  /** Switches the bot. Returns the error to show, or null when it worked. */
  const switchBot = async (picked: PickedModel): Promise<string | null> => {
    setStatus(t("picker.switching", { bot: bot.name, provider: providerName(picked.connection) }));
    try {
      await switchWithSummary(bot.id, picked.connection.id, {
        model: savedModel(picked.model),
        effort: picked.effort,
      });
      return null;
    } catch (e) {
      return t("picker.couldNotSwitch", { reason: reasonOf(e) });
    } finally {
      setStatus(null);
    }
  };

  const onPick = async (picked: PickedModel) => {
    setError(null);
    setOpen(false);
    if (picked.connection.id === bot.connectionId) {
      try {
        await update({ id: bot.id, model: savedModel(picked.model), effort: picked.effort });
      } catch (e) {
        setError(t("chat.model.couldNotSave", { reason: reasonOf(e) }));
      }
      return;
    }
    const saved = bot.otherModelChoice ?? null;
    if (saved === "once") {
      askOnce(picked);
    } else if (saved === "switch") {
      if (working) setError(t("picker.workingReason", { bot: bot.name }));
      else setError(await switchBot(picked));
    } else {
      setAskError(null);
      setAsking(picked);
    }
  };

  const onChoose = async (choice: OtherModelChoice, remember: boolean) => {
    const picked = asking;
    if (!picked) return;
    setAskError(null);
    // "Don't ask again" is saved only once the choice has worked.
    const remembered = async () => {
      if (!remember) return;
      try {
        await update({ id: bot.id, otherModelChoice: choice });
      } catch (e) {
        setError(t("chat.model.couldNotSave", { reason: reasonOf(e) }));
      }
    };
    if (choice === "once") {
      setAsking(null);
      askOnce(picked);
      await remembered();
      return;
    }
    setSwitching(true);
    const failed = await switchBot(picked);
    setSwitching(false);
    // An error shows in the dialog, where the user is looking.
    if (failed !== null) {
      setAskError(failed);
      return;
    }
    setAsking(null);
    await remembered();
  };

  const resetChoice = async () => {
    setError(null);
    try {
      await update({ id: bot.id, otherModelChoice: null });
    } catch (e) {
      setError(t("chat.model.couldNotSave", { reason: reasonOf(e) }));
    }
  };

  const panel = (
    <PickerPanel
      bot={bot}
      narrow={narrow}
      onPick={(picked) => void onPick(picked)}
      onResetChoice={() => void resetChoice()}
      onClose={() => setOpen(false)}
    />
  );

  const trigger = (
    <button
      type="button"
      data-testid="model-picker"
      disabled={props.disabled}
      aria-label={`${t("chat.model.label")}: ${label}`}
      aria-haspopup="dialog"
      onClick={narrow ? () => setOpen(true) : undefined}
      className="inline-flex h-(--control-height) min-w-0 items-center gap-1 rounded-full px-2 text-caption text-muted hover:bg-surface-3 hover:text-fg disabled:cursor-not-allowed disabled:opacity-50 data-[state=open]:bg-surface-3"
    >
      <ProviderIcon className="size-4" />
      {/* At 390 px only the model's short name shows, in less room. */}
      <span className={cn("truncate", narrow ? "max-w-24" : "max-w-40")}>
        {narrow ? modelName : label}
      </span>
      <ChevronDown className="size-3.5 shrink-0" strokeWidth={1.5} aria-hidden="true" />
    </button>
  );

  return (
    <div className="flex min-w-0 shrink items-center">
      {narrow ? (
        <>
          {trigger}
          <Dialog
            open={open}
            onOpenChange={setOpen}
            title={t("picker.title")}
            closeLabel={t("picker.ask.cancel")}
            className={cn(
              // A bottom sheet on a phone (DESIGN.md: a sheet is a dialog's form on a phone).
              "top-auto! bottom-0! left-0! max-h-(--sheet-max-height)! w-full! translate-x-0! translate-y-0! gap-3! rounded-t-sheet rounded-b-none! pb-[max(var(--space-6),env(safe-area-inset-bottom))]",
            )}
          >
            <div data-testid="model-picker-sheet" className="flex min-h-0 flex-col">
              {panel}
            </div>
          </Dialog>
        </>
      ) : (
        <Popover
          open={open}
          onOpenChange={setOpen}
          label={t("picker.title")}
          side="top"
          align="start"
          className="flex w-[min(44rem,calc(100vw-var(--space-8)))] max-w-none! flex-col overflow-hidden p-0!"
          trigger={trigger}
        >
          {panel}
        </Popover>
      )}
      <OtherModelDialog
        bot={bot}
        current={current}
        target={asking ? { connection: asking.connection, modelLabel: labelOf(asking) } : null}
        working={working}
        busy={switching}
        error={askError}
        onChoose={(choice, remember) => void onChoose(choice, remember)}
        onCancel={() => setAsking(null)}
      />
    </div>
  );
}
