import { cn, mix, Tooltip } from "@kivobot/ui";
import { Moon, Sun } from "lucide-react";
import { type ButtonHTMLAttributes, useId } from "react";

// A theme's look as a folded-paper disc: a soft wash from the window colour through the
// card colour to the accent, with one corner folded over in the accent, like the corner
// of a sheet of paper. Drawn from the theme's own tokens, so it is right in light and dark.

/** The three colours a swatch needs. */
export interface SwatchColors {
  bg: string;
  surface: string;
  accent: string;
}

// The disc: centre 28, radius 26. The fold line cuts the top right between 15° and 75°.
// The cap above that line is turned over onto the disc, so its edge is the same arc,
// mirrored across the fold.
const P1 = "53.11 21.27";
const P2 = "34.73 2.89";
const DISC = `M ${P1} A 26 26 0 1 1 ${P2} Z`;
const FLAP = `M ${P2} A 26 26 0 0 0 ${P1} Z`;

export function SwatchArt(props: { colors: SwatchColors; className?: string }) {
  const id = useId().replace(/:/g, "");
  const { bg, surface, accent } = props.colors;
  // The back of the paper: the accent, a shade deeper toward the fold.
  const flapDeep = mix(accent, "#000000", 0.78);
  return (
    <svg
      viewBox="0 0 56 56"
      aria-hidden="true"
      className={cn("block overflow-visible", props.className)}
    >
      <defs>
        <linearGradient id={`${id}-wash`} x1="0.15" y1="0.95" x2="0.85" y2="0.1">
          <stop offset="0" stopColor={bg} />
          <stop offset="0.55" stopColor={surface} />
          <stop offset="1" stopColor={mix(accent, surface, 0.55)} />
        </linearGradient>
        <linearGradient id={`${id}-flap`} x1="0.2" y1="0.8" x2="0.8" y2="0.2">
          <stop offset="0" stopColor={flapDeep} />
          <stop offset="1" stopColor={accent} />
        </linearGradient>
      </defs>
      <path d={DISC} fill={`url(#${id}-wash)`} />
      <path d={DISC} fill="none" stroke="currentColor" strokeOpacity="0.14" strokeWidth="1" />
      {/* The crease: a faint shade where the flap lies on the sheet. */}
      <path
        d={`M ${P2} L ${P1}`}
        stroke="#000000"
        strokeOpacity="0.22"
        strokeWidth="1.5"
        strokeLinecap="round"
      />
      {/* Hover lifts the fold a little off the sheet. Position only, so reduced motion stills it. */}
      <g className="transition-transform duration-(--duration-press) ease-standard [transform-box:fill-box] group-hover/swatch:translate-x-[0.8px] group-hover/swatch:-translate-y-[0.8px] group-focus-visible/swatch:translate-x-[0.8px] group-focus-visible/swatch:-translate-y-[0.8px] motion-reduce:transition-none">
        <path d={FLAP} fill={`url(#${id}-flap)`} />
        <path d={FLAP} fill="none" stroke="#ffffff" strokeOpacity="0.18" strokeWidth="0.75" />
      </g>
    </svg>
  );
}

export interface SwatchProps extends Omit<ButtonHTMLAttributes<HTMLButtonElement>, "children"> {
  colors: SwatchColors;
  /** The accessible name, such as "Moss, light look". Also the tooltip. */
  label: string;
  /** Which look uses this swatch now, for the badge and the ring. */
  inUse: "light" | "dark" | null;
  /** Words for the badge, read after the name. */
  inUseLabel?: string;
  size?: "md" | "sm";
}

/** A swatch as its own button. In use, it has a ring and a sun or moon badge. */
export function Swatch({
  colors,
  label,
  inUse,
  inUseLabel,
  size = "md",
  className,
  ...rest
}: SwatchProps) {
  const Badge = inUse === "light" ? Sun : Moon;
  return (
    <Tooltip content={label}>
      <button
        type="button"
        aria-label={inUseLabel && inUse ? `${label}. ${inUseLabel}` : label}
        aria-pressed={inUse !== null}
        className={cn(
          "group/swatch relative shrink-0 cursor-pointer rounded-full text-fg outline-none",
          "focus-visible:ring-2 focus-visible:ring-accent focus-visible:ring-offset-2 focus-visible:ring-offset-surface-2",
          size === "md" ? "size-14" : "size-9",
          inUse ? "ring-2 ring-accent ring-offset-3 ring-offset-surface-2" : "",
          className,
        )}
        {...rest}
      >
        <SwatchArt colors={colors} className="size-full" />
        {inUse ? (
          <span className="absolute -right-1.5 -bottom-1.5 flex size-5.5 items-center justify-center rounded-full border border-border bg-surface-1 text-fg shadow-1">
            <Badge className="size-3.5" strokeWidth={1.5} aria-hidden="true" />
          </span>
        ) : null}
      </button>
    </Tooltip>
  );
}
