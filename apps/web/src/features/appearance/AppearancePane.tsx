import type { Appearance } from "@kivobot/contracts";
import { Button, Dialog, Select, Switch } from "@kivobot/ui";
import { useId, useState } from "react";
import { t } from "../../copy/en";
import { SaveError } from "../settings/SaveError";
import { SettingsGroupCard, SettingsRow } from "../settings/SettingsRow";
import { ColorSchemePicker } from "./ColorSchemePicker";
import { ContrastSlider, contrastChanged } from "./ContrastSlider";
import { DiffPreview, MessagePreview, PromptPreview } from "./FontPreviews";
import { FontRow } from "./FontRow";
import { type Look, useLook } from "./live";
import { PickerSection } from "./PickerSection";
import { ThemesSection } from "./ThemeGrid";

/** Row titles, for the settings search box. */
export const APPEARANCE_ROWS = [
  t("appearance.scheme.title"),
  t("appearance.themes.title"),
  t("appearance.interface.contrast"),
  t("appearance.interface.chatWidth"),
  t("appearance.interface.animate"),
  t("appearance.type.interfaceFont"),
  t("appearance.type.promptFont"),
  t("appearance.type.codeFont"),
  t("appearance.type.wordWrap"),
  t("appearance.reset.title"),
];

const WIDTHS: Appearance["chatWidth"][] = ["compact", "comfortable", "wide"];

function ResetRow(props: { onReset: () => void }) {
  const [confirming, setConfirming] = useState(false);
  return (
    <SettingsRow title={t("appearance.reset.title")} help={t("appearance.reset.help")} plain>
      <Button data-testid="appearance-reset" onClick={() => setConfirming(true)}>
        {t("appearance.reset.open")}
      </Button>
      <Dialog
        open={confirming}
        onOpenChange={setConfirming}
        title={t("appearance.reset.confirmTitle")}
        closeLabel={t("appearance.reset.close")}
        footer={
          <>
            <Button variant="secondary" onClick={() => setConfirming(false)}>
              {t("appearance.reset.cancel")}
            </Button>
            <Button
              variant="primary"
              data-testid="appearance-reset-confirm"
              onClick={() => {
                props.onReset();
                setConfirming(false);
              }}
            >
              {t("appearance.reset.confirm")}
            </Button>
          </>
        }
      >
        <p className="text-body">{t("appearance.reset.confirmBody")}</p>
      </Dialog>
    </SettingsRow>
  );
}

/** Where a failed or waiting save is shown. It stays in view while the pane scrolls. */
function SaveStatus(props: { look: Look }) {
  const { status, error } = props.look;
  if (status === "error") {
    return (
      <div className="sticky bottom-0 rounded-card bg-surface-2 px-4 py-2 shadow-1">
        <SaveError error={error ?? ""} onRetry={props.look.retry} />
      </div>
    );
  }
  if (status === "offline") {
    return (
      <p
        role="status"
        className="sticky bottom-0 rounded-card bg-surface-2 px-4 py-2 text-small text-muted shadow-1"
      >
        {t("appearance.status.offline")}
      </p>
    );
  }
  return null;
}

/**
 * Appearance (master plan 8.7): colour scheme, themes, contrast, chat width, avatar motion,
 * and the three fonts with live previews. Every change shows at once and is saved after a
 * short pause.
 */
export function AppearancePane() {
  const look = useLook();
  const a = look.appearance;
  const schemeId = useId();
  const themesId = useId();
  return (
    <div className="flex flex-col gap-8" data-testid="appearance-pane">
      <PickerSection
        title={t("appearance.scheme.title")}
        help={t("appearance.scheme.help")}
        labelId={schemeId}
      >
        <ColorSchemePicker
          value={a.colorScheme}
          lightRef={a.lightThemeId}
          darkRef={a.darkThemeId}
          labelId={schemeId}
          onChange={(v) => look.set("colorScheme", v)}
        />
      </PickerSection>

      <ThemesSection look={look} labelId={themesId} />

      <SettingsGroupCard title={t("appearance.interface.title")}>
        <SettingsRow
          title={t("appearance.interface.contrast")}
          help={t("appearance.interface.contrastHelp")}
          plain
          changed={contrastChanged(a.contrast)}
          onReset={() => look.set("contrast", 1)}
        >
          {({ controlId }) => (
            <ContrastSlider
              id={controlId}
              value={a.contrast}
              label={t("appearance.interface.contrast")}
              onChange={(v) => look.set("contrast", v)}
            />
          )}
        </SettingsRow>
        <SettingsRow
          title={t("appearance.interface.chatWidth")}
          help={t("appearance.interface.chatWidthHelp")}
        >
          {({ controlId }) => (
            <Select
              id={controlId}
              value={a.chatWidth}
              onValueChange={(v) => look.set("chatWidth", v as Appearance["chatWidth"])}
              options={WIDTHS.map((w) => ({ value: w, label: t(`appearance.width.${w}`) }))}
              className="w-44!"
            />
          )}
        </SettingsRow>
        <SettingsRow
          title={t("appearance.interface.animate")}
          help={t("appearance.interface.animateHelp")}
        >
          {({ controlId }) => (
            <Switch
              id={controlId}
              checked={look.animateAvatars}
              onCheckedChange={(animateAvatars) => look.change({ animateAvatars })}
            />
          )}
        </SettingsRow>
      </SettingsGroupCard>

      <SettingsGroupCard title={t("appearance.type.title")}>
        <FontRow
          kind="interface"
          title={t("appearance.type.interfaceFont")}
          help={t("appearance.type.interfaceFontHelp")}
          sizeLabel={t("appearance.type.interfaceSize")}
          font={a.interfaceFont}
          size={a.interfaceSize}
          onFont={(v) => look.set("interfaceFont", v)}
          onSize={(v) => look.set("interfaceSize", v)}
          preview={<MessagePreview />}
        />
        <FontRow
          kind="prompt"
          title={t("appearance.type.promptFont")}
          help={t("appearance.type.promptFontHelp")}
          sizeLabel={t("appearance.type.promptSize")}
          font={a.promptFont}
          size={a.promptSize}
          onFont={(v) => look.set("promptFont", v)}
          onSize={(v) => look.set("promptSize", v)}
          preview={<PromptPreview />}
        />
        <FontRow
          kind="code"
          title={t("appearance.type.codeFont")}
          help={t("appearance.type.codeFontHelp")}
          sizeLabel={t("appearance.type.codeSize")}
          font={a.codeFont}
          size={a.codeSize}
          onFont={(v) => look.set("codeFont", v)}
          onSize={(v) => look.set("codeSize", v)}
          preview={<DiffPreview />}
        />
        <SettingsRow title={t("appearance.type.wordWrap")} help={t("appearance.type.wordWrapHelp")}>
          {({ controlId }) => (
            <Switch
              id={controlId}
              checked={a.wordWrap}
              onCheckedChange={(v) => look.set("wordWrap", v)}
            />
          )}
        </SettingsRow>
      </SettingsGroupCard>

      <SettingsGroupCard title={t("appearance.reset.group")}>
        <ResetRow onReset={look.reset} />
      </SettingsGroupCard>

      <SaveStatus look={look} />
    </div>
  );
}
