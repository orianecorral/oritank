import { useTranslation } from "react-i18next";

type Props = {
  /** The field's name, shown above the button and read out for the hidden input. */
  label: string;
  accept: string;
  onFile: (file: File) => void;
  disabled?: boolean;
  /** Hide the name above the button, when the button text already says it all. */
  hideLabel?: boolean;
  /** The button text; "Choose a file" by default. */
  button?: string;
};

/**
 * A file field styled like the app's buttons. The browser's own control shows
 * "Choose File / No file chosen" in the phone's language and ignores the theme, so
 * the real input is visually hidden and the label is the button.
 */
export function FilePicker({ label, accept, onFile, disabled = false, hideLabel = false, button }: Props) {
  const { t } = useTranslation();
  return (
    <label className="flex flex-col gap-1">
      {!hideLabel && <span className="font-semibold">{label}</span>}
      <input
        type="file"
        className="peer sr-only"
        aria-label={label}
        accept={accept}
        disabled={disabled}
        onChange={(e) => {
          const file = e.target.files?.[0];
          e.target.value = "";
          if (file) onFile(file);
        }}
      />
      <span
        aria-hidden="true"
        className="btn-secondary cursor-pointer peer-focus-visible:border-accent peer-disabled:cursor-default peer-disabled:opacity-60"
      >
        {button ?? t("common.chooseFile")}
      </span>
    </label>
  );
}
