import { useRef, useState } from "react";
import { parseDecimal, parseReps } from "../workouts/logic";

/** A whole number from `min` to `max`; null when empty, undefined when invalid. */
export function parseWhole(text: string, min: number, max: number): number | null | undefined {
  const value = parseReps(text);
  if (value === null || value === undefined) return value;
  return value >= min && value <= max ? value : undefined;
}

/** A decimal ("12,5" or "12.5") from `min` to `max`; null when empty, undefined when invalid. */
export function parseBetween(text: string, min: number, max: number): number | null | undefined {
  const value = parseDecimal(text, max);
  if (value === null || value === undefined) return value;
  return value >= min ? value : undefined;
}

/**
 * The bottom of a range: it cannot be cleared while the top is set, nor go above it.
 * `undefined` marks the field invalid (nothing is saved).
 */
export function rangeMin(value: number | null | undefined, max: number | null): number | null | undefined {
  if (value === undefined) return undefined;
  if (value === null) return max === null ? null : undefined;
  return max !== null && value > max ? undefined : value;
}

/**
 * The top of a range: it cannot go below the bottom. (A top without a bottom is refused by
 * `repo.updatePrescription`, which checks the row as stored.)
 */
export function rangeMax(value: number | null | undefined, min: number | null): number | null | undefined {
  if (value === undefined || value === null) return value;
  return min !== null && value < min ? undefined : value;
}

type TextProps = {
  value: string | null;
  onSave: (value: string | null) => void;
  label: string;
  maxLength: number;
  /** A required field is never saved empty. */
  required?: boolean;
  multiline?: boolean;
  className?: string;
};

/**
 * A text cell that keeps what is typed and saves each change at once (empty saves null),
 * like the logbook's number cells, so nothing is lost if the app closes.
 */
export function TextField({ value, onSave, label, maxLength, required = false, multiline = false, className = "" }: TextProps) {
  const [text, setText] = useState(value ?? "");
  const saved = useRef(value);
  const invalid = required && text.trim() === "";

  function change(next: string) {
    setText(next);
    const trimmed = next.trim();
    const parsed = trimmed === "" ? null : trimmed;
    if ((parsed !== null || !required) && parsed !== saved.current) {
      saved.current = parsed;
      onSave(parsed);
    }
  }

  const common = {
    className: `field ${invalid ? "border-danger" : ""} ${className}`,
    value: text,
    maxLength,
    "aria-label": label,
    "aria-invalid": invalid,
    autoComplete: "off",
  };
  return multiline ? (
    <textarea {...common} rows={2} onChange={(e) => change(e.target.value)} />
  ) : (
    <input {...common} onChange={(e) => change(e.target.value)} />
  );
}
