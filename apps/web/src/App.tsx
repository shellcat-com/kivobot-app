import { Toast, ToastProvider } from "@kivobot/ui";
import { useEffect } from "react";
import { t } from "./copy/en";
import { PhoneAlerts } from "./features/phone/PhoneAlerts";
import { AppShell } from "./features/shell";
import { applyAndCache } from "./features/shell/appearance";
import { useShell } from "./features/shell/store";
import { ChangeNotices } from "./features/undo/ChangeNotices";
import { useAppStore, useSettings } from "./hooks";

/**
 * The root. It keeps the look in step with the saved appearance, shows notices, and
 * renders the shell, which owns the layout below it (docs/architecture/runtime.md).
 */
export function App() {
  const { settings } = useSettings();
  const appearance = settings?.appearance;
  const notices = useAppStore((s) => s.notices);
  const dismiss = useAppStore((s) => s.dismissNotice);
  const ownNotices = useShell((s) => s.notices);
  const dismissOwn = useShell((s) => s.dismissNotice);

  // The cached look was applied before the first render (main.tsx). Saved settings win.
  useEffect(() => {
    if (appearance) applyAndCache(appearance);
  }, [appearance]);

  return (
    <ToastProvider>
      {/* The Mac's banner for phone access (T54) sits above the shell and takes its own room. */}
      <div className="flex h-full flex-col">
        <PhoneAlerts />
        <div className="min-h-0 flex-1">
          <AppShell />
        </div>
      </div>
      <ChangeNotices />
      {notices.map((n) => (
        <Toast
          key={`daemon-${n.id}`}
          open
          title={n.text}
          closeLabel={t("shell.dismiss")}
          onOpenChange={(open) => {
            if (!open) dismiss(n.id);
          }}
        />
      ))}
      {ownNotices.map((n) => (
        <Toast
          key={`shell-${n.id}`}
          open
          title={n.text}
          closeLabel={t("shell.dismiss")}
          onOpenChange={(open) => {
            if (!open) dismissOwn(n.id);
          }}
        />
      ))}
    </ToastProvider>
  );
}
