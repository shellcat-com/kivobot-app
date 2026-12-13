import { Button, Dialog, Kbd } from "@kivobot/ui";
import { t } from "../../copy/en";
import { FIXED_KEYS, keysText, SHORTCUT_ROWS, type ShortcutGroup, useShortcutKeys } from "./keys";
import { shell, useShell } from "./store";

const GROUPS: ShortcutGroup[] = ["general", "bots", "chat"];

/**
 * The keyboard shortcuts of master plan 8.6, printed the way this system prints them, with
 * the keys the user set in Settings (T35).
 */
export function ShortcutsDialog() {
  const open = useShell((s) => s.shortcutsOpen);
  const setOpen = useShell((s) => s.setShortcuts);
  const keys = useShortcutKeys();
  return (
    <Dialog
      open={open}
      onOpenChange={setOpen}
      title={t("shell.keys.title")}
      closeLabel={t("shell.close")}
      footer={
        <Button
          variant="secondary"
          onClick={() => {
            setOpen(false);
            shell().openSettings("shortcuts");
          }}
        >
          {t("shortcuts.change")}
        </Button>
      }
    >
      <div className="flex flex-col gap-4">
        {GROUPS.map((group) => (
          <section key={group} className="flex flex-col gap-2">
            <h3 className="text-caption font-medium text-faint">{t(`shortcuts.group.${group}`)}</h3>
            <dl className="grid grid-cols-[1fr_auto] gap-x-6 gap-y-2 text-body">
              {SHORTCUT_ROWS.filter((row) => row.group === group).map((row) => (
                <div key={row.name} className="contents">
                  <dt className="text-muted">{t(row.label)}</dt>
                  <dd className="justify-self-end">
                    <Kbd>{keysText(keys[row.name])}</Kbd>
                    {row.name === "switchBot" ? (
                      <>
                        <span className="px-1 text-faint">–</span>
                        <Kbd keys="mod+9" />
                      </>
                    ) : null}
                  </dd>
                </div>
              ))}
              {FIXED_KEYS.filter((row) => row.group === group).map((row) => (
                <div key={row.keys} className="contents">
                  <dt className="text-muted">{t(row.label)}</dt>
                  <dd className="justify-self-end">
                    <Kbd keys={row.keys} />
                  </dd>
                </div>
              ))}
            </dl>
          </section>
        ))}
      </div>
    </Dialog>
  );
}
