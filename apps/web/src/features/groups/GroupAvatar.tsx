import type { AvatarColor } from "@kivobot/contracts";
import { cn } from "@kivobot/ui";

// A group's avatar (M2, T41): a paper pinwheel, folded from a square. Each of its four
// blades takes a member's colour, in two tones like a bot's fold: the blade in the light
// tone, the fold behind it in the dark one. Two members alternate; three or more go round.
// The outline is the same for every group, so it never looks like one bot.

/** The pinwheel's blades in a 40 by 40 box: the blade, then the fold behind it. */
const BLADES: Array<[blade: string, back: string]> = [
  ["20,20 5,5 20,5", "20,20 20,5 35,5"],
  ["20,20 35,5 35,20", "20,20 35,20 35,35"],
  ["20,20 35,35 20,35", "20,20 20,35 5,35"],
  ["20,20 5,35 5,20", "20,20 5,20 5,5"],
];

/** The colour of each blade, from the members' colours in order. */
export function bladeColors(colors: readonly AvatarColor[]): AvatarColor[] {
  if (colors.length === 0) return [];
  return BLADES.map((_, i) => colors[i % Math.min(colors.length, 4)] as AvatarColor);
}

export function GroupAvatar(props: {
  colors: readonly AvatarColor[];
  size?: number;
  /** The accessible name. Without it the avatar is hidden from screen readers. */
  label?: string;
  className?: string;
}) {
  const size = props.size ?? 40;
  const colors = bladeColors(props.colors);
  return (
    <svg
      viewBox="0 0 40 40"
      width={size}
      height={size}
      data-testid="group-avatar"
      className={cn("shrink-0", props.className)}
      role={props.label ? "img" : undefined}
      aria-label={props.label}
      aria-hidden={props.label ? undefined : true}
    >
      {colors.length === 0 ? (
        <rect x={5} y={5} width={30} height={30} rx={3} fill="var(--surface-3)" />
      ) : (
        BLADES.map(([blade, back], i) => {
          const color = colors[i] as AvatarColor;
          return (
            // biome-ignore lint/suspicious/noArrayIndexKey: the four blades never move.
            <g key={i}>
              <polygon
                points={back}
                style={{ fill: `var(--bot-${color}-lo)`, stroke: `var(--bot-${color}-lo)` }}
                strokeWidth={0.5}
                strokeLinejoin="round"
              />
              <polygon
                points={blade}
                style={{ fill: `var(--bot-${color}-hi)`, stroke: `var(--bot-${color}-hi)` }}
                strokeWidth={0.5}
                strokeLinejoin="round"
              />
            </g>
          );
        })
      )}
    </svg>
  );
}
