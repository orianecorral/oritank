import { useTranslation } from "react-i18next";
import { type Range, RANGES } from "./logic";

/** 1 month, 3 months, 6 months (the default), 1 year, All. */
export function RangePicker({ value, onChange }: { value: Range; onChange: (range: Range) => void }) {
  const { t } = useTranslation();
  return (
    <div role="group" aria-label={t("progress.range.label")} className="flex border border-border text-sm">
      {RANGES.map((range) => (
        <button
          key={range}
          type="button"
          aria-pressed={value === range}
          onClick={() => onChange(range)}
          className={`min-h-11 flex-1 px-1 font-medium ${value === range ? "bg-text/15 font-bold" : "text-muted"}`}
        >
          {t(`progress.range.${range}`)}
        </button>
      ))}
    </div>
  );
}
