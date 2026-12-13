import { notify, registerBadge, registerNotifier, setBadge } from "../notify";
import { shell } from "../shell/store";
import { installDesktop } from "./index";

// Loaded by the shell's loadFeatures before the first render. Inside the Mac app this swaps
// in native notifications and the Dock badge (T36). In a browser tab it does nothing.

if (typeof window !== "undefined") {
  installDesktop(window, {
    registerNotifier,
    registerBadge,
    notify,
    setBadge,
    openSettings: () => shell().openSettings(),
  });
}
