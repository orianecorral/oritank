import { useId } from "react";

/**
 * Small SVG charts for Progress (decision D1: no chart library). They draw what they are given;
 * the numbers come from `progress/logic`. Each chart is an image with a label for screen readers.
 */

export type ChartPoint = { x: number; y: number; marked: boolean };

/** A vertical red fade, for the area under a line and for bars. */
function Fade({ id, from, to }: { id: string; from: number; to: number }) {
  return (
    <defs>
      <linearGradient id={id} x1="0" y1="0" x2="0" y2="1">
        <stop offset="0" stopColor="currentColor" stopOpacity={from} />
        <stop offset="1" stopColor="currentColor" stopOpacity={to} />
      </linearGradient>
    </defs>
  );
}

/** A linear map from [d0, d1] onto [r0, r1]; a flat domain maps onto the middle. */
export function scale(d0: number, d1: number, r0: number, r1: number): (v: number) => number {
  if (d0 === d1) return () => (r0 + r1) / 2;
  return (v) => r0 + ((v - d0) / (d1 - d0)) * (r1 - r0);
}

const W = 300;

/**
 * A line chart. Marked points (PRs) get a filled dot. `compact` is the sparkline: shorter and
 * without the min and max labels.
 */
export function LineChart({
  label,
  points,
  compact = false,
  format = String,
}: {
  label: string;
  points: readonly ChartPoint[];
  compact?: boolean;
  format?: (n: number) => string;
}) {
  const fade = useId();
  if (points.length === 0) return null;
  const h = compact ? 40 : 140;
  const pad = compact ? 4 : 16;
  const xs = points.map((p) => p.x);
  const ys = points.map((p) => p.y);
  const [yMin, yMax] = [Math.min(...ys), Math.max(...ys)];
  const x = scale(Math.min(...xs), Math.max(...xs), pad, W - pad);
  const y = scale(yMin, yMax, h - pad, pad);
  const coords = points.map((p) => `${x(p.x).toFixed(1)},${y(p.y).toFixed(1)}`);
  return (
    <svg role="img" aria-label={label} viewBox={`0 0 ${W} ${h}`} className="draw w-full text-accent" preserveAspectRatio="none">
      {points.length > 1 && (
        <>
          <Fade id={fade} from={0.45} to={0} />
          <polygon points={`${coords[0]!.split(",")[0]},${h} ${coords.join(" ")} ${coords.at(-1)!.split(",")[0]},${h}`} fill={`url(#${fade})`} />
          <polyline points={coords.join(" ")} fill="none" stroke="currentColor" strokeWidth={2} vectorEffect="non-scaling-stroke" />
        </>
      )}
      {points.map((p, i) =>
        p.marked || points.length === 1 ? (
          <circle key={i} data-mark={p.marked ? "" : undefined} cx={x(p.x)} cy={y(p.y)} r={compact ? 2.5 : 4} fill="currentColor" />
        ) : null,
      )}
      {!compact && (
        <>
          <text x={2} y={11} className="fill-[var(--color-muted)] text-[10px]">
            {format(yMax)}
          </text>
          {yMax !== yMin && (
            <text x={2} y={h - 3} className="fill-[var(--color-muted)] text-[10px]">
              {format(yMin)}
            </text>
          )}
        </>
      )}
    </svg>
  );
}

/** A row of bars, one per value (a week), scaled to the largest; the peak is written. */
export function Bars({ label, values }: { label: string; values: readonly number[] }) {
  const fade = useId();
  const h = 36;
  const peak = Math.max(0, ...values);
  const step = W / Math.max(values.length, 1);
  const y = scale(0, peak || 1, 0, h - 2);
  return (
    <svg role="img" aria-label={label} viewBox={`0 0 ${W + 24} ${h}`} className="w-full text-accent">
      <Fade id={fade} from={1} to={0.35} />
      {values.map((v, i) => (
        <rect key={i} className="grow" x={i * step + 1} y={h - y(v)} width={Math.max(step - 2, 1)} height={y(v)} fill={`url(#${fade})`} />
      ))}
      <text x={W + 4} y={12} className="fill-[var(--color-muted)] text-[10px]">
        {peak}
      </text>
    </svg>
  );
}
