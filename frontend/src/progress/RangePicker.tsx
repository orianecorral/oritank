import { useTranslation } from "react-i18next";
import { type Range, RANGES } from "./logic";

/** 3 months, 6 months (the default), 1 year, All. */
export function RangePicker({ value, onChange }: { value: Range; onChange: (range: Range) => void }) {
  const { t } = useTranslation();
  return (
    <div role="group" aria-label={t("progress.range.label")} className="flex gap-1 rounded-lg border border-border p-1 text-sm">
      {RANGES.map((range) => (
        <button
          key={range}
          type="button"
          aria-pressed={value === range}
          onClick={() => onChange(range)}
          className={`min-h-9 flex-1 rounded-md px-2 font-medium ${value === range ? "bg-hot-fill text-accent-text" : "text-muted"}`}
        >
          {t(`progress.range.${range}`)}
        </button>
      ))}
    </div>
  );
}
