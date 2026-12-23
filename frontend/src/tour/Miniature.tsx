import type { ReactNode } from "react";
import type { StepId } from "./steps";

/** A small drawing of each step, so the tour means something on an account that is still empty. A short screen keeps the room for the page. */
export function Miniature({ step }: { step: StepId }) {
  return (
    <svg viewBox="0 0 300 96" className="w-full shrink-0 border border-border bg-bg [@media(max-height:700px)]:hidden" aria-hidden="true">
      {DRAWINGS[step]}
    </svg>
  );
}

const DAYS = [0, 1, 2, 3, 4, 5, 6];
const TRAINED = new Set([1, 4, 8, 10, 13, 15, 18, 22, 25]);
const LINE = "M24 74 66 62 108 66 150 46 192 50 234 30 276 20";

const DRAWINGS: Record<StepId, ReactNode> = {
  // The week, and today's card under it.
  workout: (
    <>
      {DAYS.map((d) => (
        <g key={d}>
          <rect x={14 + d * 39} y={12} width={35} height={26} className={d === 2 ? "fill-text/25" : "fill-text/8"} />
          {[0, 2, 4].includes(d) && <rect x={24 + d * 39} y={30} width={15} height={4} className={d === 0 ? "fill-text" : "fill-hot"} />}
        </g>
      ))}
      <rect x={14} y={46} width={269} height={38} className="fill-hot-deep" />
      <rect x={24} y={56} width={90} height={7} className="fill-white" />
      <rect x={24} y={69} width={60} height={5} className="fill-white/50" />
      <rect x={198} y={55} width={75} height={20} className="fill-white" />
      <path d="M231 60v10l9-5z" className="fill-black" />
    </>
  ),
  // One set on the whole screen: the load, and one big button.
  gym: (
    <>
      <text x={104} y={56} textAnchor="middle" className="figure fill-text text-[52px]">
        80
      </text>
      <text x={196} y={56} textAnchor="middle" className="figure fill-text text-[52px]">
        5
      </text>
      <text x={150} y={52} textAnchor="middle" className="figure fill-muted text-[26px]">
        ×
      </text>
      <rect x={14} y={66} width={272} height={20} className="fill-hot" />
      <path d="M143 76l5 5 10-10" className="fill-none stroke-white" strokeWidth={3} />
    </>
  ),
  // Weeks as rows, Sessions on their days.
  program: (
    <>
      {[0, 1, 2].map((w) =>
        DAYS.map((d) => (
          <rect
            key={`${w}-${d}`}
            x={14 + d * 39}
            y={12 + w * 25}
            width={35}
            height={21}
            className={[0, 2, 4].includes(d) ? (w === 0 ? "fill-text" : "fill-hot") : "fill-text/8"}
          />
        )),
      )}
    </>
  ),
  // A month, its training days filled in.
  history: (
    <>
      {Array.from({ length: 28 }, (_, i) => (
        <rect key={i} x={14 + (i % 7) * 39} y={10 + Math.floor(i / 7) * 20} width={35} height={16} className={TRAINED.has(i) ? "fill-hot" : "fill-text/8"} />
      ))}
    </>
  ),
  progress: (
    <>
      {[24, 48, 72].map((y) => (
        <path key={y} d={`M14 ${y}H286`} className="stroke-border" />
      ))}
      <path d={LINE} className="fill-none stroke-hot" strokeWidth={4} strokeLinejoin="round" />
      <circle cx={276} cy={20} r={6} className="fill-text" />
    </>
  ),
  // The phone keeps the sets; they leave for the server later.
  offline: (
    <>
      <rect x={44} y={10} width={46} height={76} className="fill-none stroke-text" strokeWidth={3} />
      {[24, 38, 52].map((y) => (
        <rect key={y} x={54} y={y} width={26} height={7} className="fill-hot" />
      ))}
      <path d="M110 48H190" className="fill-none stroke-muted" strokeWidth={3} strokeDasharray="6 7" />
      <path d="M182 40l9 8-9 8" className="fill-none stroke-muted" strokeWidth={3} />
      <path d="M216 66a14 14 0 0 1 0-28 20 20 0 0 1 38-3 16 16 0 0 1 2 31z" className="fill-none stroke-text" strokeWidth={3} />
      <path d="M227 50l7 7 12-13" className="fill-none stroke-hot" strokeWidth={4} />
    </>
  ),
};
