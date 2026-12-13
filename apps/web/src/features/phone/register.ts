import { Smartphone } from "lucide-react";
import { t } from "../../copy/en";
import { registerSettingsPane } from "../settings/registry";
import { onPhoneListener } from "./api";
import { PHONE_ROWS, PhonePane } from "./PhonePane";

// Settings → Phone (T54), in the "app" group after Data. Only on the Mac's own page: the
// phone listener has no routes to manage phone access, so a phone never shows this pane.

if (typeof window !== "undefined" && !onPhoneListener()) {
  registerSettingsPane({
    id: "phone",
    group: "app",
    order: 70,
    label: t("phone.nav"),
    icon: Smartphone,
    rows: PHONE_ROWS,
    component: PhonePane,
  });
}
