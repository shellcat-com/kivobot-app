import type { Appearance } from "@kivobot/contracts";
import { cn, resolveLook, type Scheme } from "@kivobot/ui";
import { Check } from "lucide-react";
import type { CSSProperties } from "react";
import { t } from "../../copy/en";
import { useRovingRadio } from "./roving";

type ColorScheme = Appearance["colorScheme"];

export const COLOR_SCHEMES: readonly ColorScheme[] = ["system", "light", "dark"];

/** The token values of the theme a look uses, as variables for a small drawing. */
export function previewVars(ref: string, scheme: Scheme): CSSProperties {
  const set = resolveLook(ref, scheme).tokens;
  return {
    "--p-bg": set.bg,
    "--p-s1": set["surface-1"],
    "--p-s2": set["surface-2"],
    "--p-s3": set["surface-3"],
    "--p-line": set.border,
    "--p-faint": set["text-faint"],
    "--p-accent": set.accent,
  } as CSSProperties;
}

/** A tiny window: sidebar, a message, a reply, and the message box with its send dot. */
function MiniWindow(props: { themeRef: string; scheme: Scheme; className?: string }) {
  return (
    <div
      aria-hidden="true"
      data-preview-scheme={props.scheme}
      style={previewVars(props.themeRef, props.scheme)}
      className={cn("absolute inset-0 flex bg-(--p-bg)", props.className)}
    >
      <div className="flex w-1/4 flex-col gap-1.5 bg-(--p-s1) p-2">
        <span className="h-1.5 w-3/4 rounded-full bg-(--p-s3)" />
        <span className="h-1.5 w-full rounded-full bg-(--p-s2)" />
        <span className="h-1.5 w-2/3 rounded-full bg-(--p-s2)" />
      </div>
      <div className="flex flex-1 flex-col gap-1.5 p-2">
        <span className="h-2 w-1/3 self-end rounded-full bg-(--p-s3)" />
        <span className="h-4 w-3/4 rounded-control bg-(--p-s2)" />
        <span className="h-1.5 w-1/2 rounded-full bg-(--p-faint) opacity-60" />
        <span className="mt-auto flex h-3.5 items-center justify-end rounded-full border border-(--p-line) bg-(--p-s1) px-1">
          <span className="size-1.5 rounded-full bg-(--p-accent)" />
        </span>
      </div>
    </div>
  );
}

function SchemePreview(props: { scheme: ColorScheme; lightRef: string; darkRef: string }) {
  if (props.scheme === "light") return <MiniWindow themeRef={props.lightRef} scheme="light" />;
  if (props.scheme === "dark") return <MiniWindow themeRef={props.darkRef} scheme="dark" />;
  // System: the light look on the left half, the dark look on the right.
  return (
    <>
      <MiniWindow
        themeRef={props.lightRef}
        scheme="light"
        className="[clip-path:inset(0_50%_0_0)]"
      />
      <MiniWindow themeRef={props.darkRef} scheme="dark" className="[clip-path:inset(0_0_0_50%)]" />
    </>
  );
}

/** System, Light, and Dark as three cards with a small preview in the current theme. */
export function ColorSchemePicker(props: {
  value: ColorScheme;
  /** The themes of the light look and the dark look, for the previews. */
  lightRef: string;
  darkRef: string;
  labelId: string;
  onChange: (scheme: ColorScheme) => void;
}) {
  const { itemProps } = useRovingRadio({
    values: COLOR_SCHEMES,
    value: props.value,
    onChoose: props.onChange,
  });
  return (
    <div
      role="radiogroup"
      aria-labelledby={props.labelId}
      data-testid="color-scheme-picker"
      className="grid grid-cols-3 gap-3"
    >
      {COLOR_SCHEMES.map((scheme, i) => {
        const on = scheme === props.value;
        return (
          <div
            key={scheme}
            {...itemProps(i)}
            data-testid={`scheme-${scheme}`}
            className={cn(
              "group flex cursor-pointer flex-col gap-2 rounded-card border bg-surface-2 p-2",
              on ? "border-accent ring-1 ring-accent" : "border-border hover:bg-surface-3",
            )}
          >
            <div className="relative aspect-[16/9] overflow-hidden rounded-control border border-border">
              <SchemePreview scheme={scheme} lightRef={props.lightRef} darkRef={props.darkRef} />
            </div>
            <span className="flex items-center justify-center gap-1.5 text-small font-medium">
              {on ? (
                <Check className="size-4 text-accent" strokeWidth={1.5} aria-hidden="true" />
              ) : null}
              {t(`appearance.scheme.${scheme}`)}
            </span>
          </div>
        );
      })}
    </div>
  );
}
