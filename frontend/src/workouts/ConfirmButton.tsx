import { useState } from "react";

type Props = { label: string; confirmLabel: string; onConfirm: () => void; className?: string };

/** A destructive button that asks for a second tap instead of a browser dialog. */
export function ConfirmButton({ label, confirmLabel, onConfirm, className = "" }: Props) {
  const [armed, setArmed] = useState(false);
  return (
    <button
      type="button"
      className={`${className} ${armed ? "border-danger bg-danger text-accent-text" : "text-danger"}`}
      onClick={() => (armed ? onConfirm() : setArmed(true))}
      onBlur={() => setArmed(false)}
    >
      {armed ? confirmLabel : label}
    </button>
  );
}
