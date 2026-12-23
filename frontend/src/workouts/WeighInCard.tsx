import { type FormEvent, useState } from "react";
import { useTranslation } from "react-i18next";
import { Sheet } from "../calendar/Sheet";
import { localDb } from "../db/local";
import { formatNumber } from "./format";
import { useLatestWeighIn, useLogWrite } from "./hooks";
import { MAX_BODYWEIGHT_KG, localDate, parseDecimal, weighInIsStale } from "./logic";
import { addWeighIn } from "./repo";

/** One line: the latest Weigh-in, a nudge when it is more than 7 days old, and the way to a new one. */
export function WeighInCard() {
  const { t, i18n } = useTranslation();
  const latest = useLatestWeighIn();
  const [open, setOpen] = useState(false);
  if (latest.isPending) return null;
  const row = latest.data ?? null;
  const stale = weighInIsStale(row?.measured_on ?? null, new Date());
  return (
    <section aria-labelledby="weigh-in-title" className="flex items-center justify-between gap-3 border-y border-border py-3">
      <div className="min-w-0">
        <h2 id="weigh-in-title" className="text-sm font-semibold">
          {t("workout.weighIn.title")}
        </h2>
        <p className="text-sm text-muted">
          {row
            ? t("workout.weighIn.latest", {
                kg: formatNumber(row.bodyweight_kg, i18n.language),
                date: new Intl.DateTimeFormat(i18n.language, { dateStyle: "medium" }).format(new Date(`${row.measured_on}T12:00:00`)),
              })
            : t("workout.weighIn.none")}
        </p>
        {stale && (
          <p role="status" className="text-sm text-accent">
            {row ? t("workout.weighIn.stale") : t("workout.weighIn.first")}
          </p>
        )}
      </div>
      <button type="button" className="btn-secondary shrink-0" onClick={() => setOpen(true)}>
        {t("workout.weighIn.add")}
      </button>
      {open && <WeighInSheet onClose={() => setOpen(false)} />}
    </section>
  );
}

function WeighInSheet({ onClose }: { onClose: () => void }) {
  const { t } = useTranslation();
  const write = useLogWrite();
  const [text, setText] = useState("");
  const [invalid, setInvalid] = useState(false);

  async function submit(event: FormEvent) {
    event.preventDefault();
    const kg = parseDecimal(text, MAX_BODYWEIGHT_KG);
    if (kg === undefined || kg === null || kg <= 0) {
      setInvalid(true);
      return;
    }
    const now = new Date();
    await write(() => addWeighIn(localDb, kg, localDate(now), now));
    onClose();
  }

  return (
    <Sheet title={t("workout.weighIn.title")} onClose={onClose}>
      <form onSubmit={(e) => void submit(e)} className="flex flex-col gap-3">
        <label className="flex flex-col gap-1 text-sm font-medium">
          {t("workout.weighIn.label")}
          <input
            className="field figure min-h-16 text-center text-4xl"
            inputMode="decimal"
            autoFocus
            value={text}
            onChange={(e) => setText(e.target.value)}
            aria-invalid={invalid}
            placeholder={t("workout.weighIn.placeholder")}
          />
        </label>
        {invalid && (
          <p role="alert" className="text-sm text-danger">
            {t("workout.weighIn.invalid")}
          </p>
        )}
        <button type="submit" className="btn-primary">
          {t("workout.weighIn.save")}
        </button>
      </form>
    </Sheet>
  );
}
