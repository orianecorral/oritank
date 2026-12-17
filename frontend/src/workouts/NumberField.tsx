import { useRef, useState } from "react";

type Props = {
  value: number | null;
  /** Returns the parsed value, null for an empty field, or undefined when invalid. */
  parse: (text: string) => number | null | undefined;
  onSave: (value: number | null) => void;
  label: string;
  inputMode?: "decimal" | "numeric";
  className?: string;
  /** Greyed text shown while empty, such as the same set from last time. */
  placeholder?: string;
};

/**
 * A logbook cell. It keeps what is typed (so "12," stays while typing "12,5") and saves
 * each valid value at once, so nothing is lost if the app is closed mid-Workout.
 */
export function NumberField({ value, parse, onSave, label, inputMode = "decimal", className = "", placeholder }: Props) {
  const [text, setText] = useState(value === null ? "" : String(value).replace(".", ","));
  const [invalid, setInvalid] = useState(false);
  /** The last value saved from here: the `value` prop lags until the write is read back. */
  const saved = useRef(value);

  function change(next: string) {
    setText(next);
    const parsed = parse(next);
    setInvalid(parsed === undefined);
    if (parsed !== undefined && parsed !== saved.current) {
      saved.current = parsed;
      onSave(parsed);
    }
  }

  return (
    <input
      className={`h-10 w-12 rounded-md border bg-surface px-1 text-center text-base font-semibold text-text outline-none placeholder:font-normal placeholder:text-muted/60 focus:border-accent ${
        invalid ? "border-danger" : "border-border"
      } ${className}`}
      inputMode={inputMode}
      enterKeyHint="next"
      autoComplete="off"
      value={text}
      placeholder={placeholder}
      onChange={(e) => change(e.target.value)}
      aria-label={label}
      aria-invalid={invalid}
    />
  );
}
