import { t } from "../../copy/en";
import { SystemInfo } from "./SystemInfo";

/** Diagnostics: the system info from `app.doctor`. */
export function DiagnosticsPane() {
  return (
    <div className="flex flex-col gap-6">
      <p className="px-1 text-small text-muted">{t("settings.diagnostics.intro")}</p>
      <SystemInfo />
    </div>
  );
}
