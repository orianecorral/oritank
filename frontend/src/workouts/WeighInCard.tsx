import { type FormEvent, useState } from "react";
import { useTranslation } from "react-i18next";
import { localDb } from "../db/local";
import { formatNumber } from "./format";
import { useLatestWeighIn, useLogWrite } from "./hooks";
import { MAX_BODYWEIGHT_KG, localDate, parseDecimal, weighInIsStale } from "./logic";
import { addWeighIn } from "./repo";

/** The latest Weigh-in, a nudge when it is more than 7 days old, and a form for a new one. */
export function WeighInCard() {
  const { t, i18n } = useTranslation();
  const latest = useLatestWeighIn();
  const write = useLogWrite();
  const [text, setText] = useState("");
  const [invalid, setInvalid] = useState(false);

  if (latest.isPending) return null;
  const row = latest.data ?? null;
  const stale = weighInIsStale(row?.measured_on ?? null, new Date());

  async function submit(event: FormEvent) {
    event.preventDefault();
    const kg = parseDecimal(text, MAX_BODYWEIGHT_KG);
    if (kg === undefined || kg === null || kg <= 0) {
      setInvalid(true);
      return;
    }
    setInvalid(false);
    const now = new Date();
    await write(() => addWeighIn(localDb, kg, localDate(now), now));
    setText("");
  }

  return (
    <section aria-labelledby="weigh-in-title" className="rounded-xl border border-border bg-surface p-4">
      <h2 id="weigh-in-title" className="font-semibold">
        {t("workout.weighIn.title")}
      </h2>
      <p className="text-sm text-muted">
        {row
          ? t("workout.weighIn.latest", {
              kg: formatNumber(row.bodyweight_kg, i18n.language),
              date: new Intl.DateTimeFormat(i18n.language, { dateStyle: "medium" }).format(
                new Date(`${row.measured_on}T12:00:00`),
              ),
            })
          : t("workout.weighIn.none")}
      </p>
      {stale && (
        <p role="status" className="mt-1 text-sm font-medium text-accent">
          {row ? t("workout.weighIn.stale") : t("workout.weighIn.first")}
        </p>
      )}
      <form onSubmit={submit} className="mt-3 flex gap-2">
        <input
          className="field w-28"
          inputMode="decimal"
          value={text}
          onChange={(e) => setText(e.target.value)}
          aria-label={t("workout.weighIn.label")}
          aria-invalid={invalid}
          placeholder={t("workout.weighIn.placeholder")}
        />
        <button type="submit" className="btn-secondary">
          {t("workout.weighIn.save")}
        </button>
      </form>
      {invalid && (
        <p role="alert" className="mt-1 text-sm text-danger">
          {t("workout.weighIn.invalid")}
        </p>
      )}
    </section>
  );
}
