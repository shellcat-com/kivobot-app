import type { CustomTheme } from "@kivobot/contracts";
import { cn, IconButton, type Scheme, type TokenSet, Tooltip } from "@kivobot/ui";
import { Copy, Download, Pencil, Trash2 } from "lucide-react";
import { t } from "../../copy/en";
import { settingsCardClass } from "../settings/SettingsRow";
import { Swatch, type SwatchColors } from "./Swatch";

/** A card in the grid: a built-in theme with two looks, or a custom theme with one. */
export interface ThemeEntry {
  /** What a setting holds: a built-in id or `custom-<id>`. */
  ref: string;
  name: string;
  looks: Partial<Record<Scheme, TokenSet>>;
  /** Set for a custom theme. */
  custom?: CustomTheme;
}

export function swatchColors(set: TokenSet): SwatchColors {
  return { bg: set.bg, surface: set["surface-2"], accent: set.accent };
}

export interface ThemeCardProps {
  entry: ThemeEntry;
  lightRef: string;
  darkRef: string;
  /** A swatch was clicked: use this theme for that look. */
  onPick: (scheme: Scheme, ref: string) => void;
  /** The name was clicked: use it for every look it has. */
  onUseAll: (entry: ThemeEntry) => void;
  onCopy: (entry: ThemeEntry) => void;
  onEdit?: (theme: CustomTheme) => void;
  onExport?: (theme: CustomTheme) => void;
  onDelete?: (theme: CustomTheme) => void;
}

const SCHEMES: Scheme[] = ["light", "dark"];

function sourceWord(theme: CustomTheme): string {
  if (theme.source.kind === "openvsx") return t("appearance.themes.sourceOpenVsx");
  if (theme.source.kind === "imported") return t("appearance.themes.sourceImported");
  return t("appearance.themes.sourceCreated");
}

/**
 * Each look is its own swatch button (DESIGN.md: "Moss, light look"). The swatch in use
 * for light has a sun badge and a ring, the one for dark a moon badge and a ring. The
 * name uses the theme for every look it has. Copy is on every card; a custom theme also has
 * Edit, Export, and Delete.
 */
export function ThemeCard(props: ThemeCardProps) {
  const { entry } = props;
  const name = entry.name;
  const looks = SCHEMES.filter((s) => entry.looks[s] !== undefined);
  const both = looks.length === 2;
  const used = looks.some((s) => (s === "light" ? props.lightRef : props.darkRef) === entry.ref);
  const nameTip = both
    ? t("appearance.themes.useBoth", { name })
    : t(looks[0] === "light" ? "appearance.themes.useLight" : "appearance.themes.useDark", {
        name,
      });
  const custom = entry.custom;
  const copyButton = (
    <IconButton label={t("appearance.themes.copy", { name })} onClick={() => props.onCopy(entry)}>
      <Copy className="size-4" strokeWidth={1.5} aria-hidden="true" />
    </IconButton>
  );
  return (
    <div
      data-testid={`theme-${entry.ref}`}
      data-in-use={used || undefined}
      className={cn(
        "relative flex min-w-0 flex-col gap-3 p-3",
        settingsCardClass,
        used ? "ring-1 ring-accent/60" : "",
      )}
    >
      {custom ? (
        <span className="absolute top-2 left-2.5 text-caption text-faint">
          {sourceWord(custom)}
        </span>
      ) : null}
      <div className="flex items-center justify-center gap-4 pt-2 pb-1">
        {looks.map((scheme) => {
          const set = entry.looks[scheme] as TokenSet;
          const current = scheme === "light" ? props.lightRef : props.darkRef;
          const inUse = current === entry.ref ? scheme : null;
          return (
            <Swatch
              key={scheme}
              data-testid={`swatch-${entry.ref}-${scheme}`}
              colors={swatchColors(set)}
              label={t(
                scheme === "light" ? "appearance.themes.lightLook" : "appearance.themes.darkLook",
                { name },
              )}
              inUse={inUse}
              inUseLabel={t(
                scheme === "light" ? "appearance.themes.inUseLight" : "appearance.themes.inUseDark",
              )}
              onClick={() => props.onPick(scheme, entry.ref)}
            />
          );
        })}
      </div>
      <div className="flex min-w-0 items-center gap-1">
        <Tooltip content={nameTip}>
          <button
            type="button"
            aria-label={nameTip}
            onClick={() => props.onUseAll(entry)}
            className="min-w-0 flex-1 truncate rounded-control px-1 py-0.5 text-left text-body font-medium outline-none hover:text-accent focus-visible:ring-2 focus-visible:ring-accent"
          >
            {name}
          </button>
        </Tooltip>
        {custom ? null : copyButton}
      </div>
      {custom ? (
        // A custom theme's four actions get their own row, so the name is never squeezed.
        <div className="-mt-2 flex min-w-0 items-center justify-end gap-0.5">
          {copyButton}
          {props.onEdit ? (
            <IconButton
              label={t("appearance.themes.edit", { name })}
              onClick={() => props.onEdit?.(custom)}
            >
              <Pencil className="size-4" strokeWidth={1.5} aria-hidden="true" />
            </IconButton>
          ) : null}
          {props.onExport ? (
            <IconButton
              label={t("appearance.themes.export", { name })}
              onClick={() => props.onExport?.(custom)}
            >
              <Download className="size-4" strokeWidth={1.5} aria-hidden="true" />
            </IconButton>
          ) : null}
          {props.onDelete ? (
            <IconButton
              label={t("appearance.themes.delete", { name })}
              onClick={() => props.onDelete?.(custom)}
            >
              <Trash2 className="size-4" strokeWidth={1.5} aria-hidden="true" />
            </IconButton>
          ) : null}
        </div>
      ) : null}
    </div>
  );
}
