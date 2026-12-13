import { type CSSProperties, type ReactElement, useState } from "react";
import { cn } from "../cn.ts";
import { type Facet, FOLDS, type FoldDrawing } from "./folds.ts";
import { type BadgeKind, postureFor, swayFor } from "./posture.ts";
import { type AvatarColor, type AvatarShape, BOT_STATE_WORDS, type BotState } from "./types.ts";

export interface BotAvatarProps {
  shape: AvatarShape;
  color: AvatarColor;
  state?: BotState;
  /** 24, 32, 40, 64, or 96. Below 28 px the simpler drawing is used. */
  size?: number;
  /** The primary bot carries a small spark at the top corner. */
  isPrimary?: boolean;
  /** The bot's name. The accessible name becomes "{label}, {state}". Without it the avatar is decorative. */
  label?: string;
  /** Turns avatar motion off. Posture and badge stay. Also off under prefers-reduced-motion. */
  animate?: boolean;
  className?: string;
}

/** Below this size the 24 px drawing is used. */
export const SMALL_DRAWING_MAX = 28;

function FacetShape({ facet, color }: { facet: Facet; color: AvatarColor }) {
  const fill = `var(--bot-${color}-${facet.tone})`;
  return <polygon className="kv-av-facet" points={facet.points} style={{ fill, stroke: fill }} />;
}

function Figure({ drawing, color }: { drawing: FoldDrawing; color: AvatarColor }) {
  const { flap, grid } = drawing;
  const flapEl = (
    <g
      className="kv-av-flap"
      style={{ transformOrigin: `${flap.hinge[0]}px ${flap.hinge[1]}px` } as CSSProperties}
    >
      {flap.facets.map((facet) => (
        <FacetShape key={facet.points} facet={facet} color={color} />
      ))}
    </g>
  );
  const body = drawing.body.map((facet) => (
    <FacetShape key={facet.points} facet={facet} color={color} />
  ));
  const half = grid / 2;
  return (
    <g transform={drawing.turn ? `rotate(${drawing.turn} ${half} ${half})` : undefined}>
      {flap.behind ? flapEl : null}
      {body}
      {flap.behind ? null : flapEl}
    </g>
  );
}

/** The state badge, drawn on its own 24 unit grid. Shape and glyph differ per state. */
function BadgeGlyph({ kind }: { kind: Exclude<BadgeKind, "none"> }): ReactElement {
  const ring = "var(--avatar-ring, var(--bg))";
  const ink = "var(--ink-on-fill)";
  const stroke = {
    fill: "none",
    stroke: ink,
    strokeWidth: 2.4,
    strokeLinecap: "round",
    strokeLinejoin: "round",
  } as const;
  switch (kind) {
    case "dots":
      return (
        <>
          <rect x={0} y={4} width={24} height={16} rx={8} fill={ring} />
          <rect x={1.75} y={5.75} width={20.5} height={12.5} rx={6.25} fill="var(--text-muted)" />
          <circle cx={7} cy={12} r={1.9} fill={ink} />
          <circle cx={12} cy={12} r={1.9} fill={ink} />
          <circle cx={17} cy={12} r={1.9} fill={ink} />
        </>
      );
    case "turning":
      return (
        <>
          <circle cx={12} cy={12} r={12} fill={ring} />
          <circle cx={12} cy={12} r={10} fill="var(--text-muted)" />
          <g className="kv-av-turning">
            <path d="M12 6.2a5.8 5.8 0 1 1-5.8 5.8" {...stroke} />
            <path d="M12 3.6 15 6.2 12 8.8Z" fill={ink} />
          </g>
        </>
      );
    case "question":
      return (
        <>
          <circle cx={12} cy={12} r={12} fill={ring} />
          <circle cx={12} cy={12} r={10} fill="var(--warning)" />
          <path d="M9.1 9.5a2.9 2.9 0 1 1 4.4 2.5c-1 .6-1.5 1.1-1.5 2.1" {...stroke} />
          <circle cx={12} cy={17.4} r={1.4} fill={ink} />
        </>
      );
    case "pause":
      return (
        <>
          <rect x={0.5} y={0.5} width={23} height={23} rx={6.5} fill={ring} />
          <rect x={2.5} y={2.5} width={19} height={19} rx={4.5} fill="var(--warning)" />
          <rect x={8} y={7.5} width={2.8} height={9} rx={1} fill={ink} />
          <rect x={13.2} y={7.5} width={2.8} height={9} rx={1} fill={ink} />
        </>
      );
    case "check":
      return (
        <>
          <circle cx={12} cy={12} r={12} fill={ring} />
          <circle cx={12} cy={12} r={10} fill="var(--success)" />
          <path d="M7.3 12.4l3.1 3.1 6.3-6.6" {...stroke} />
        </>
      );
    case "alert":
      return (
        <>
          <path d="M12 0 24 12 12 24 0 12Z" fill={ring} strokeLinejoin="round" />
          <path d="M12 2.9 21.1 12 12 21.1 2.9 12Z" fill="var(--danger)" />
          <path d="M12 7.6v5" {...stroke} />
          <circle cx={12} cy={16.3} r={1.4} fill={ink} />
        </>
      );
  }
}

/**
 * True once the state differs from the state the avatar mounted with. The one-off settle and
 * hop play on a change of state only, not each time an avatar appears (a row scrolled into
 * view, a header shown again).
 */
function useChangedSinceMount(state: BotState): boolean {
  const [first] = useState(state);
  const [changed, setChanged] = useState(false);
  if (!changed && state !== first) setChanged(true);
  return changed;
}

/**
 * A bot's avatar: one paper fold in one colour. State shows three ways at once: the flap,
 * the lean, and the corner badge (master plan 8.4 and section 9).
 */
export function BotAvatar({
  shape,
  color,
  state = "idle",
  size = 40,
  isPrimary = false,
  label,
  animate = true,
  className,
}: BotAvatarProps) {
  const fold = FOLDS[shape];
  const small = size < SMALL_DRAWING_MAX;
  const drawing = small ? fold.small : fold.full;
  const posture = postureFor(state, drawing);
  const badgeSize = Math.round(Math.min(28, Math.max(11, size * 0.38)));
  const sparkSize = Math.round(Math.min(22, Math.max(10, size * 0.3)));
  const name = label ? `${label}, ${BOT_STATE_WORDS[state]}` : undefined;
  const changed = useChangedSinceMount(state);

  const style = {
    width: size,
    height: size,
    "--av-flap": `${posture.flap}deg`,
    "--av-sway": `${swayFor(drawing)}deg`,
    "--av-lean": `${posture.lean}deg`,
    "--av-squash": String(posture.squash),
    "--av-opacity": String(posture.opacity),
    "--av-badge": `${badgeSize}px`,
    "--av-spark": `${sparkSize}px`,
  } as CSSProperties;

  return (
    <span
      className={cn("kv-avatar", className)}
      data-shape={shape}
      data-color={color}
      data-state={state}
      data-animate={animate ? "true" : "false"}
      data-small={small ? "true" : "false"}
      data-changed={changed ? "true" : undefined}
      {...(name ? { role: "img", "aria-label": name } : { "aria-hidden": true })}
      style={style}
    >
      <svg
        className="kv-av-svg"
        viewBox={`0 0 ${drawing.grid} ${drawing.grid}`}
        width={size}
        height={size}
        aria-hidden="true"
        focusable="false"
      >
        <g
          className="kv-av-figure"
          style={{ transformOrigin: `${drawing.grid / 2}px ${drawing.grid * 0.94}px` }}
        >
          <Figure drawing={drawing} color={color} />
        </g>
      </svg>
      {posture.badge !== "none" ? (
        <svg className="kv-av-badge" viewBox="0 0 24 24" aria-hidden="true" focusable="false">
          <BadgeGlyph kind={posture.badge} />
        </svg>
      ) : null}
      {isPrimary ? (
        <svg className="kv-av-spark" viewBox="0 0 24 24" aria-hidden="true" focusable="false">
          <circle cx={12} cy={12} r={12} fill="var(--avatar-ring, var(--bg))" />
          <path d="M12 2.5 14 10 21.5 12 14 14 12 21.5 10 14 2.5 12 10 10Z" fill="var(--text)" />
        </svg>
      ) : null}
    </span>
  );
}
