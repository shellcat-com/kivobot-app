import { Button, cn, detectPlatform, Kbd } from "@kivobot/ui";
import { useEffect, useRef, useState } from "react";
import { t } from "../../copy/en";
import {
  FIXED_KEYS,
  type KeysProblem,
  keysFromEvent,
  keysProblem,
  keysText,
  SHORTCUT_ROWS,
  SHORTCUTS,
  type ShortcutGroup,
  type ShortcutName,
  type ShortcutRow,
  setRecording,
  useShortcutKeys,
  withKeys,
} from "../shell/keys";
import { SaveError } from "./SaveError";
import { SettingsGroupCard, SettingsRow } from "./SettingsRow";
import { useSave } from "./useSave";

/** Row titles, for the search box. */
export const SHORTCUTS_ROWS = [
  ...SHORTCUT_ROWS.map((row) => t(row.label)),
  ...FIXED_KEYS.map((row) => t(row.label)),
  t("shortcuts.resetAll"),
];

const GROUPS: ShortcutGroup[] = ["general", "bots", "chat"];

/** A refusal in words, naming the other shortcut when the keys are taken. */
export function problemText(problem: KeysProblem, keys: string): string {
  const printed = keysText(keys);
  const mac = detectPlatform() === "mac";
  switch (problem.kind) {
    case "needsModifier":
      return t("shortcuts.problem.needsModifier", {
        mods: mac ? "⌘ or ⌃" : "Ctrl",
        alt: mac ? "⌥" : "Alt",
      });
    case "reserved":
      return t("shortcuts.problem.reserved", { keys: printed });
    case "taken":
      return t("shortcuts.problem.taken", { keys: printed, other: t(problem.label) });
  }
}

/**
 * One shortcut: its description, and a button with its keys. Clicking the button records the
 * next keys pressed; Esc cancels. Keys another shortcut uses are refused with its name.
 */
function ShortcutLine(props: {
  row: ShortcutRow;
  keys: string;
  recording: boolean;
  onRecord: (on: boolean) => void;
}) {
  const s = useSave();
  const { row, keys } = props;
  const title = t(row.label);
  const [problem, setProblem] = useState<string | null>(null);
  const button = useRef<HTMLButtonElement>(null);
  const changed = keys !== SHORTCUTS[row.name];
  const { onRecord } = props;

  useEffect(() => {
    if (!props.recording) return;
    const platform = detectPlatform();
    setRecording(true);
    // Capture, before any shortcut handler: while recording, keys go here and nowhere else.
    const onKey = (event: KeyboardEvent) => {
      if (event.key === "Tab") {
        onRecord(false);
        return;
      }
      event.preventDefault();
      event.stopPropagation();
      if (event.key === "Escape") {
        onRecord(false);
        return;
      }
      const next = keysFromEvent(event, platform);
      if (next === null) return;
      onRecord(false);
      const why = keysProblem(row.name, next, s.settings?.shortcuts);
      if (why) {
        setProblem(problemText(why, next));
        return;
      }
      setProblem(null);
      void s.save({ shortcuts: withKeys(s.settings?.shortcuts, row.name, next) });
    };
    // Recording stops when focus leaves the button, the window loses focus, or a click lands
    // anywhere else, so no later key press is taken by surprise.
    const stop = () => onRecord(false);
    const onPointer = (event: PointerEvent) => {
      if (!button.current?.contains(event.target as Node)) stop();
    };
    const target = button.current;
    window.addEventListener("keydown", onKey, true);
    window.addEventListener("pointerdown", onPointer, true);
    window.addEventListener("blur", stop);
    target?.addEventListener("blur", stop);
    return () => {
      window.removeEventListener("keydown", onKey, true);
      window.removeEventListener("pointerdown", onPointer, true);
      window.removeEventListener("blur", stop);
      target?.removeEventListener("blur", stop);
      setRecording(false);
    };
  }, [props.recording, onRecord, row.name, s]);

  return (
    <SettingsRow
      title={title}
      changed={!s.readOnly && changed}
      onReset={() => {
        setProblem(null);
        void s.save({ shortcuts: withKeys(s.settings?.shortcuts, row.name, null) });
      }}
      below={
        <>
          {problem ? (
            <p role="alert" className="text-small text-danger" data-testid="shortcut-problem">
              {problem}
            </p>
          ) : null}
          <SaveError error={s.error} onRetry={() => void s.retry()} />
        </>
      }
    >
      {({ controlId }) => (
        <button
          ref={button}
          id={controlId}
          type="button"
          disabled={s.readOnly}
          aria-label={
            props.recording
              ? t("shortcuts.recordingFor", { name: title })
              : t("shortcuts.record", { name: title, keys: keysText(keys) })
          }
          aria-pressed={props.recording}
          data-testid={`shortcut-${row.name}`}
          onClick={() => {
            setProblem(null);
            onRecord(!props.recording);
          }}
          className={cn(
            "inline-flex h-(--control-height) min-w-28 items-center justify-center rounded-control px-2.5 text-small",
            "bg-(--field) hover:bg-surface-3 disabled:opacity-50",
            props.recording && "outline-2 outline-accent outline-offset-2",
          )}
        >
          {props.recording ? (
            <span className="text-muted">{t("shortcuts.recording")}</span>
          ) : (
            <Kbd className="border-0 bg-transparent text-fg">{keysText(keys)}</Kbd>
          )}
        </button>
      )}
    </SettingsRow>
  );
}

function FixedLine(props: { title: string; keys: string; to?: string }) {
  return (
    <SettingsRow plain title={props.title} help={t("shortcuts.cantChange")}>
      <span className="flex items-center gap-1 px-2.5">
        <Kbd>{keysText(props.keys)}</Kbd>
        {props.to ? (
          <>
            <span className="text-faint">–</span>
            <Kbd>{keysText(props.to)}</Kbd>
          </>
        ) : null}
      </span>
    </SettingsRow>
  );
}

/** Keyboard shortcuts: every shortcut, grouped, each one changeable but the fixed ones. */
export function ShortcutsPane() {
  const s = useSave();
  const keys = useShortcutKeys();
  const [recording, setRecordingRow] = useState<ShortcutName | null>(null);
  const anyChanged = Object.keys(s.settings?.shortcuts ?? {}).length > 0;
  return (
    <div className="flex flex-col gap-6">
      <div className="flex flex-wrap items-center justify-between gap-3 px-1">
        <p className="min-w-0 flex-1 basis-60 text-small text-muted">{t("shortcuts.help")}</p>
        <Button
          variant="secondary"
          disabled={!anyChanged || s.readOnly}
          title={anyChanged ? undefined : t("shortcuts.resetAllHelp")}
          data-testid="shortcuts-reset-all"
          onClick={() => {
            setRecordingRow(null);
            void s.save({ shortcuts: {} });
          }}
        >
          {t("shortcuts.resetAll")}
        </Button>
      </div>
      {GROUPS.map((group) => (
        <SettingsGroupCard key={group} title={t(`shortcuts.group.${group}`)}>
          {SHORTCUT_ROWS.filter((row) => row.group === group).map((row) =>
            row.fixed ? (
              <FixedLine
                key={row.name}
                title={t(row.label)}
                keys={keys[row.name]}
                to={row.name === "switchBot" ? "mod+9" : undefined}
              />
            ) : (
              <ShortcutLine
                key={row.name}
                row={row}
                keys={keys[row.name]}
                recording={recording === row.name}
                onRecord={(on) => setRecordingRow(on ? row.name : null)}
              />
            ),
          )}
          {FIXED_KEYS.filter((row) => row.group === group).map((row) => (
            <FixedLine key={row.keys} title={t(row.label)} keys={row.keys} />
          ))}
        </SettingsGroupCard>
      ))}
    </div>
  );
}
