import { useMemo } from "react";
import { qrMatrix, qrPath } from "./qr";

// The pairing QR code (T54). A camera reads dark modules on a light ground best, so the
// tile keeps those two colours in every theme. They are the one fixed pair of colours here,
// like a brand logo on an app tile: a machine reads them, not a person.

const QUIET = 4;

export function QrCode(props: { value: string; label: string; size?: number }) {
  const matrix = useMemo(() => qrMatrix(props.value), [props.value]);
  const path = useMemo(() => qrPath(matrix), [matrix]);
  const side = matrix.length + QUIET * 2;
  const size = props.size ?? 176;
  return (
    <svg
      role="img"
      aria-label={props.label}
      data-testid="phone-qr"
      data-value={props.value}
      viewBox={`${-QUIET} ${-QUIET} ${side} ${side}`}
      width={size}
      height={size}
      shapeRendering="crispEdges"
      className="shrink-0 rounded-card shadow-(--card-edge)"
    >
      <rect x={-QUIET} y={-QUIET} width={side} height={side} fill="#ffffff" />
      <path d={path} fill="#111111" />
    </svg>
  );
}
