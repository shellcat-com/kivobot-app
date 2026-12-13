import { cn, Menu, resolveLook, type Scheme, THEMES, Tooltip } from "@kivobot/ui";
import {
  Check,
  ChevronsUpDown,
  CircleArrowUp,
  CircleHelp,
  Info,
  Keyboard,
  Palette,
  Pause,
  Play,
  Settings2,
  Stethoscope,
} from "lucide-react";
import { useState } from "react";
import { t } from "../../copy/en";
import { useAppStore, useConnectionStatus, useSettings, useUsage } from "../../hooks";
import { SwatchArt } from "../appearance/Swatch";
import { openUpdates } from "../updates/store";
import { useUpdateCount } from "../updates/useUpdateCount";
import { shortcutText } from "./keys";
import { type ColorScheme, setColorScheme, setPausedAll } from "./scheme";
import { shell } from "./store";
import { UsageSummary } from "./UsageSummary";
import { YouAvatar } from "./YouAvatar";

const ICON = "size-4";
const SCHEMES: readonly ColorScheme[] = ["system", "light", "dark"];

/** A theme's name, for a built-in id or a `custom-<id>` reference. */
function useThemeName(ref: string): string {
  const custom = useAppStore((s) =>
    ref.startsWith("custom-") ? s.customThemes[ref.slice("custom-".length)] : undefined,
  );
  if (custom) return custom.name;
  return (THEMES as Record<string, { name: string }>)[ref]?.name ?? ref;
}

/** The current theme of one look, as a small folded disc and its name. Opens Appearance. */
function LookItem(props: { scheme: Scheme; themeRef: string }) {
  const name = useThemeName(props.themeRef);
  const tokens = resolveLook(props.themeRef, props.scheme).tokens;
  const label = props.scheme === "light" ? t("yourMenu.lightLook") : t("yourMenu.darkLook");
  return (
    <Menu.Item
      onSelect={() => shell().openSettings("appearance")}
      icon={
        <SwatchArt
          className="size-4"
          colors={{
            bg: tokens.bg ?? "",
            surface: tokens["surface-2"] ?? "",
            accent: tokens.accent ?? "",
          }}
        />
      }
      shortcut={name}
      aria-label={`${label}: ${name}`}
      data-testid={`menu-look-${props.scheme}`}
    >
      {label}
    </Menu.Item>
  );
}

function ThemeSubmenu() {
  const { settings } = useSettings();
  const appearance = settings?.appearance;
  return (
    <Menu.Sub>
      <Menu.SubTrigger icon={<Palette className={ICON} strokeWidth={1.5} />}>
        {t("yourMenu.theme")}
      </Menu.SubTrigger>
      <Menu.SubContent className="min-w-60" data-testid="menu-theme">
        {SCHEMES.map((scheme) => {
          const on = appearance?.colorScheme === scheme;
          return (
            <Menu.Item
              key={scheme}
              role="menuitemradio"
              aria-checked={on}
              onSelect={() => setColorScheme(scheme)}
              icon={on ? <Check className={ICON} strokeWidth={1.5} /> : <span />}
            >
              {t(`yourMenu.scheme.${scheme}`)}
            </Menu.Item>
          );
        })}
        {appearance ? (
          <>
            <Menu.Separator />
            <LookItem scheme="light" themeRef={appearance.lightThemeId} />
            <LookItem scheme="dark" themeRef={appearance.darkThemeId} />
          </>
        ) : null}
      </Menu.SubContent>
    </Menu.Sub>
  );
}

/** Your avatar, with a small dot while a program has an update (T51). */
function AvatarWithDot(props: { name: string; updates: number }) {
  return (
    <span className="relative inline-flex shrink-0">
      <YouAvatar name={props.name} />
      {props.updates > 0 ? (
        <span
          aria-hidden="true"
          data-testid="updates-dot"
          className="absolute -top-0.5 -right-0.5 size-2.5 rounded-full bg-accent ring-2 ring-(--avatar-ring)"
        />
      ) : null}
    </span>
  );
}

/**
 * Your menu (T32), opened from your avatar at the foot of the roster: the usage summary,
 * Settings, Updates (T51), Keyboard shortcuts, Theme, Help, and Pause all. KivoBot has no
 * accounts, so there is no sign-out and no upgrade. It also holds the Updates dialog.
 */
export function YourMenu(props: { variant: "sidebar" | "rail" }) {
  const { settings } = useSettings();
  const { connection } = useConnectionStatus();
  const { refresh } = useUsage();
  const [open, setOpen] = useState(false);
  const updates = useUpdateCount();
  const name = settings?.userName.trim() || t("shell.you");
  const paused = settings?.paused ?? false;
  const offline = connection !== "open";
  const rail = props.variant === "rail";

  const trigger = (
    <Menu.Trigger asChild>
      <button
        type="button"
        data-testid="your-menu"
        aria-label={
          updates > 0
            ? `${t("yourMenu.open", { name })}. ${t("agentUpdates.dotLabel")}`
            : t("yourMenu.open", { name })
        }
        className={cn(
          "flex items-center rounded-card text-left hover:bg-(--hover-wash) data-[state=open]:bg-surface-3 [--avatar-ring:var(--surface-1)] hover:[--avatar-ring:var(--surface-2)] data-[state=open]:[--avatar-ring:var(--surface-3)]",
          rail ? "size-11 justify-center" : "h-11 min-w-0 flex-1 gap-2.5 px-2",
        )}
      >
        <AvatarWithDot name={name} updates={updates} />
        {rail ? null : (
          <>
            <span className="flex min-w-0 flex-1 flex-col leading-tight">
              <span className="truncate text-small font-medium text-fg">{name}</span>
              <span className="truncate text-caption text-faint">
                {paused ? t("yourMenu.pausedNote") : t("yourMenu.onThisMac")}
              </span>
            </span>
            <ChevronsUpDown className="size-4 shrink-0 text-faint" strokeWidth={1.5} />
          </>
        )}
      </button>
    </Menu.Trigger>
  );

  return (
    <Menu.Root
      open={open}
      onOpenChange={(next) => {
        setOpen(next);
        if (next && !offline) refresh();
      }}
    >
      {rail ? (
        <Tooltip content={t("yourMenu.label")} side="right">
          {trigger}
        </Tooltip>
      ) : (
        trigger
      )}
      <Menu.Content
        side={rail ? "right" : "top"}
        align={rail ? "end" : "start"}
        sideOffset={8}
        aria-label={t("yourMenu.label")}
        data-testid="your-menu-content"
        className="w-80 max-w-[calc(100vw-2rem)] p-1.5"
      >
        {rail ? (
          // The rail shows only your avatar, so the menu names you. Beside the full roster
          // your name is already on the button that opened it.
          <div className="flex items-center gap-2.5 px-2 pt-1 pb-2.5">
            <YouAvatar name={name} size={32} />
            <span className="flex min-w-0 flex-col leading-tight">
              <span className="truncate text-body font-semibold text-fg">{name}</span>
              <span className="truncate text-caption text-faint">
                {paused ? t("yourMenu.pausedNote") : t("yourMenu.onThisMac")}
              </span>
            </span>
          </div>
        ) : null}
        {/* The usage card is one item, so the menu holds only items. It opens the Usage
            pane in Settings (T35). */}
        <Menu.Item
          onSelect={() => shell().openSettings("usage")}
          data-testid="usage-summary"
          className="block! h-auto! rounded-card bg-surface-2 px-0! data-highlighted:bg-surface-3 [&>span]:block [&>span]:whitespace-normal"
        >
          <UsageSummary />
        </Menu.Item>
        <Menu.Separator className="my-1.5" />
        <Menu.Group>
          <Menu.Item
            icon={<Settings2 className={ICON} strokeWidth={1.5} />}
            shortcut={shortcutText("mod+,")}
            onSelect={() => shell().openSettings("general")}
            data-testid="menu-settings"
          >
            {t("yourMenu.settings")}
          </Menu.Item>
          <Menu.Item
            icon={<CircleArrowUp className={ICON} strokeWidth={1.5} />}
            onSelect={() => openUpdates()}
            data-testid="menu-updates"
          >
            {updates > 0
              ? t("agentUpdates.menuItemCount", { n: updates })
              : t("agentUpdates.menuItem")}
          </Menu.Item>
          <Menu.Item
            icon={<Keyboard className={ICON} strokeWidth={1.5} />}
            shortcut={shortcutText("mod+/")}
            onSelect={() => shell().setShortcuts(true)}
          >
            {t("yourMenu.shortcuts")}
          </Menu.Item>
          <ThemeSubmenu />
          <Menu.Sub>
            <Menu.SubTrigger icon={<CircleHelp className={ICON} strokeWidth={1.5} />}>
              {t("yourMenu.help")}
            </Menu.SubTrigger>
            <Menu.SubContent className="min-w-52">
              <Menu.Item
                icon={<Stethoscope className={ICON} strokeWidth={1.5} />}
                onSelect={() => shell().openSettings("diagnostics")}
              >
                {t("yourMenu.diagnostics")}
              </Menu.Item>
              <Menu.Item
                icon={<Info className={ICON} strokeWidth={1.5} />}
                onSelect={() => shell().openSettings("about")}
              >
                {t("yourMenu.about")}
              </Menu.Item>
            </Menu.SubContent>
          </Menu.Sub>
        </Menu.Group>
        <Menu.Separator className="my-1.5" />
        <Menu.Item
          icon={
            paused ? (
              <Play className={ICON} strokeWidth={1.5} />
            ) : (
              <Pause className={ICON} strokeWidth={1.5} />
            )
          }
          disabled={offline}
          onSelect={() => setPausedAll(!paused)}
          data-testid="menu-pause-all"
        >
          {paused ? t("yourMenu.resumeAll") : t("yourMenu.pauseAll")}
        </Menu.Item>
      </Menu.Content>
    </Menu.Root>
  );
}
