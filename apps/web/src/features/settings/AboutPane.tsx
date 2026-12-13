import { BotAvatar, cn } from "@kivobot/ui";
import { t } from "../../copy/en";
import { UpdatesCard, updateRows } from "./AppUpdates";
import { SettingsGroupCard, SettingsRow, settingsCardClass } from "./SettingsRow";
import { useDoctor } from "./SystemInfo";

export const ABOUT_ROWS = [
  t("settings.about.version"),
  t("settings.about.privacy"),
  t("settings.about.credentials"),
  ...updateRows(),
];

/** About: what KivoBot is, its version, what it keeps private, and (in the Mac app) updates. */
export function AboutPane() {
  const { report } = useDoctor();
  return (
    <div className="flex flex-col gap-8">
      <div className={cn("flex items-center gap-4 p-5", settingsCardClass)}>
        <BotAvatar shape="crane" color="teal" size={64} animate={false} />
        <div className="flex min-w-0 flex-col gap-0.5">
          <h3 className="text-title font-semibold">{t("shell.appName")}</h3>
          <p className="text-body text-muted">{t("settings.about.tagline")}</p>
        </div>
      </div>
      <SettingsGroupCard title={t("settings.about.details")}>
        <SettingsRow plain title={t("settings.about.version")}>
          <span className="text-body text-muted tabular-nums">
            {report ? report.app.version : t("settings.diagnostics.unknown")}
          </span>
        </SettingsRow>
        <SettingsRow
          plain
          title={t("settings.about.privacy")}
          help={t("settings.about.privacyHelp")}
        />
        <SettingsRow
          plain
          title={t("settings.about.credentials")}
          help={t("settings.about.credentialsHelp")}
        />
      </SettingsGroupCard>
      <UpdatesCard />
    </div>
  );
}
