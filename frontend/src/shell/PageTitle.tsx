import type { CSSProperties } from "react";

/** Width of the word in average capitals, so the type can fill the line without measuring it. */
const capitals = (word: string) =>
  [...word.toUpperCase()].reduce((sum, c) => sum + (c === "M" || c === "W" ? 1.35 : c === "I" ? 0.5 : 1), 0);

/**
 * A tab's poster title: the word set as wide as the screen, rising over a red line that
 * draws itself. All motion is in index.css (`.hero`).
 */
export function PageTitle({ children, as: Tag = "h1" }: { children: string; as?: "h1" | "p" }) {
  return (
    <div className="hero" style={{ "--chars": Math.max(capitals(children), 5) } as CSSProperties}>
      <Tag className="hero-title">{children}</Tag>
    </div>
  );
}

/** The circled arrow at the end of a row that opens a page. */
export function RowArrow() {
  return (
    <svg viewBox="0 0 24 24" className="row-arrow" fill="none" stroke="currentColor" strokeWidth={1.5} aria-hidden="true">
      <circle cx={12} cy={12} r={11} />
      <path d="M7.5 12h9m-3.5-3.5 3.5 3.5-3.5 3.5" />
    </svg>
  );
}
