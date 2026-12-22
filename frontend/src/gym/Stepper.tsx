import { useLayoutEffect, useRef, useState } from "react";
import { formatNumber } from "../workouts/format";

type Props = {
  /** What is shown: the set's own number, or the one proposed for it. */
  value: number | null;
  step: number;
  parse: (text: string) => number | null | undefined;
  onSave: (value: number | null) => void;
  label: string;
  less: string;
  more: string;
  /** Before the number: "+" for added kg, "−" for assistance. */
  sign?: string;
  unit?: string;
  max: number;
  size: "huge" | "big" | "small";
  lang: string;
  inputMode?: "decimal" | "numeric";
};

const NUMBER = { huge: "h-28", big: "h-16", small: "h-12" } as const;
/** The tallest each number gets, in rem; a long one shrinks to fit between its buttons. */
const TALLEST = { huge: 6.5, big: 3.75, small: 2.25 } as const;
const BUTTON = { huge: "h-20 w-16 text-4xl", big: "h-16 w-16 text-3xl", small: "h-12 w-12 text-2xl" } as const;

/**
 * A number between two thumb-sized buttons; tapping the number types it. Each change is saved at
 * once. Taps count from the last number asked for, since `value` lags until the write is read back.
 */
export function Stepper({ value, step, parse, onSave, label, less, more, sign = "", unit, max, size, lang, inputMode = "decimal" }: Props) {
  /** The number set from here, until then the one given. */
  const [own, setOwn] = useState<number | null | undefined>(undefined);
  const latest = useRef<number | null | undefined>(undefined);
  /** What is being typed, or null when the field is left. */
  const [typed, setTyped] = useState<string | null>(null);
  const input = useRef<HTMLInputElement>(null);
  /** Just entered and not typed in: the first key replaces the whole number. */
  const fresh = useRef(false);
  const typing = typed !== null;
  useLayoutEffect(() => {
    if (typing) input.current?.select();
  }, [typing]);
  const shown = own ?? value;
  const invalid = typed !== null && parse(typed) === undefined;

  function save(next: number | null) {
    latest.current = next;
    setOwn(next);
    onSave(next);
  }
  function move(by: number) {
    const from = latest.current ?? value ?? 0;
    const next = Math.min(max, Math.max(0, Math.round((from + by) * 100) / 100));
    setTyped(null);
    if (next !== (latest.current ?? value)) save(next);
  }
  function type(text: string) {
    setTyped(text);
    const parsed = parse(text);
    if (parsed !== undefined && parsed !== latest.current) save(parsed);
  }

  const text = typed ?? (shown === null ? "—" : `${sign}${formatNumber(shown, lang)}`);
  const button = `grid shrink-0 place-items-center border border-text/35 font-bold transition-[scale,background-color] active:scale-95 active:bg-text/15 ${BUTTON[size]}`;
  return (
    <div className="flex items-center gap-1">
      <button type="button" aria-label={less} className={button} onClick={() => move(-step)}>
        −
      </button>
      <label className="@container flex min-w-0 flex-1 flex-col items-center">
        <input
          ref={input}
          className={`figure w-full min-w-0 bg-transparent text-center leading-none outline-none focus:bg-text/10 ${NUMBER[size]} ${invalid ? "text-danger" : ""}`}
          aria-label={label}
          aria-invalid={invalid}
          inputMode={inputMode}
          enterKeyHint="done"
          autoComplete="off"
          value={text}
          style={{ fontSize: `min(${TALLEST[size]}rem, calc(225cqw / ${Math.max(3, text.length)}))` }}
          onFocus={() => {
            fresh.current = true;
            setTyped(shown === null ? "" : String(shown).replace(".", ","));
          }}
          // The tap that enters the field puts a caret in it, which drops the selection.
          onClick={(e) => {
            if (fresh.current) e.currentTarget.select();
            fresh.current = false;
          }}
          onChange={(e) => {
            fresh.current = false;
            type(e.target.value);
          }}
          onBlur={() => setTyped(null)}
          onKeyDown={(e) => e.key === "Enter" && e.currentTarget.blur()}
        />
        {unit && <span className="text-sm font-semibold text-muted">{unit}</span>}
      </label>
      <button type="button" aria-label={more} className={button} onClick={() => move(step)}>
        +
      </button>
    </div>
  );
}
