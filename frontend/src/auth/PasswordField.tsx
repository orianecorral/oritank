import { useId, useState } from "react";
import { useTranslation } from "react-i18next";

/** The shortest password the server accepts (`accounts.MIN_PASSWORD_LENGTH`). */
export const MIN_PASSWORD_LENGTH = 12;

type Props = {
  label: string;
  value: string;
  onChange: (value: string) => void;
  autoComplete: "current-password" | "new-password";
  hint?: string;
};

/** A password input with a button to read what was typed. */
export function PasswordField({ label, value, onChange, autoComplete, hint }: Props) {
  const { t } = useTranslation();
  const id = useId();
  const [shown, setShown] = useState(false);
  return (
    <div className="flex flex-col gap-1 text-sm font-medium">
      <label htmlFor={id}>{label}</label>
      <div className="relative">
        <input
          id={id}
          className="field w-full pr-24"
          type={shown ? "text" : "password"}
          autoComplete={autoComplete}
          autoCapitalize="none"
          spellCheck={false}
          aria-describedby={hint ? `${id}-hint` : undefined}
          required
          value={value}
          onChange={(e) => onChange(e.target.value)}
        />
        <button
          type="button"
          className="absolute inset-y-0 right-0 px-3 text-sm font-semibold text-muted"
          aria-controls={id}
          onClick={() => setShown(!shown)}
        >
          {shown ? t("password.hide") : t("password.show")}
        </button>
      </div>
      {hint && (
        <p id={`${id}-hint`} className="font-normal text-muted">
          {hint}
        </p>
      )}
    </div>
  );
}
