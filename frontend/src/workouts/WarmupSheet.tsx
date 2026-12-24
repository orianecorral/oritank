import { useState } from "react";
import { useTranslation } from "react-i18next";
import { Sheet } from "../calendar/Sheet";
import type { LoadKind } from "../catalog/types";
import { Stepper } from "../gym/Stepper";
import { formatNumber } from "./format";
import { MAX_LOAD_KG, parseDecimal, parseReps } from "./logic";
import type { WarmupOffer, WarmupRow } from "./warmup";

type Props = {
  name: string;
  kind: LoadKind;
  step: number;
  /** The working load the offer leads to. */
  load: number | null;
  offer: WarmupOffer;
  onAdd: (rows: WarmupRow[]) => void;
  onClose: () => void;
};

const MAX_ROWS = 10;

/** The warm-up sets to put before an Exercise, ready to change; nothing is added before the button. */
export function WarmupSheet({ name, kind, step, load, offer, onAdd, onClose }: Props) {
  const { t, i18n } = useTranslation();
  const lang = i18n.language;
  const [rows, setRows] = useState(() => offer.rows.map((row, id) => ({ ...row, id })));
  const change = (id: number, changes: Partial<WarmupRow>) => setRows((all) => all.map((r) => (r.id === id ? { ...r, ...changes } : r)));
  const more = () =>
    setRows((all) => [...all, { load_kg: all.at(-1)?.load_kg ?? null, reps: all.at(-1)?.reps ?? 5, id: Math.max(-1, ...all.map((r) => r.id)) + 1 }]);
  const hint = offer.from === "last" ? t("warmup.fromLast") : offer.from === "load" ? t("warmup.fromLoad", { kg: formatNumber(load ?? 0, lang) }) : undefined;

  return (
    <Sheet title={t("warmup.title", { name })} subtitle={hint} onClose={onClose}>
      <ol className="flex flex-col">
        {rows.map((row, i) => (
          <li key={row.id} role="group" aria-label={t("warmup.row", { n: i + 1 })} className="flex flex-col gap-1 border-t border-border py-2">
            <div className="flex items-center justify-between">
              <span className="text-sm font-semibold">{t("warmup.row", { n: i + 1 })}</span>
              <button
                type="button"
                className="min-h-11 px-2 text-sm text-muted underline"
                aria-label={t("warmup.removeRow", { n: i + 1 })}
                onClick={() => setRows((all) => all.filter((r) => r.id !== row.id))}
              >
                {t("warmup.remove")}
              </button>
            </div>
            <div className={kind === "bodyweight" ? "" : "grid grid-cols-2 gap-3"}>
              {kind !== "bodyweight" && (
                <Stepper
                  size="small"
                  lang={lang}
                  label={t("gym.load")}
                  less={t("gym.lessLoad")}
                  more={t("gym.moreLoad")}
                  unit={t(kind === "weighted_bodyweight" ? "gym.unit.added" : kind === "assisted" ? "gym.unit.assist" : "gym.unit.kg")}
                  value={row.load_kg}
                  step={step}
                  max={MAX_LOAD_KG}
                  parse={parseDecimal}
                  onSave={(load_kg) => change(row.id, { load_kg })}
                />
              )}
              <Stepper
                size="small"
                lang={lang}
                label={t("gym.reps")}
                less={t("gym.lessReps")}
                more={t("gym.moreReps")}
                unit={t("gym.reps")}
                value={row.reps}
                step={1}
                max={999}
                parse={parseReps}
                inputMode="numeric"
                onSave={(reps) => change(row.id, { reps })}
              />
            </div>
          </li>
        ))}
      </ol>
      <button type="button" className="btn-secondary" disabled={rows.length >= MAX_ROWS} onClick={more}>
        {t("warmup.more")}
      </button>
      <button type="button" className="btn-primary" disabled={rows.length === 0} onClick={() => onAdd(rows.map(({ load_kg, reps }) => ({ load_kg, reps })))}>
        {t("warmup.add", { count: rows.length })}
      </button>
      <p className="text-sm text-muted">{t("warmup.promise")}</p>
    </Sheet>
  );
}
