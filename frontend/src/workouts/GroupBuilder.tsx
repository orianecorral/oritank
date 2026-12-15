import { useState } from "react";
import { useTranslation } from "react-i18next";
import type { CatalogExercise } from "../catalog/types";
import { ExercisePicker } from "./ExercisePicker";
import { supersetLetter } from "./groups";
import { MAX_EMOM_MINUTES } from "./repo";

type Props = { onCreate: (kind: "superset" | "emom", exerciseIds: string[], minutes: number | undefined) => void };

/** Add a Superset or an EMOM mid-Workout: pick its Exercises in order (A, B…) and, for an EMOM, its length. */
export function GroupBuilder({ onCreate }: Props) {
  const { t } = useTranslation();
  const [open, setOpen] = useState(false);
  const [kind, setKind] = useState<"superset" | "emom">("superset");
  const [picked, setPicked] = useState<CatalogExercise[]>([]);
  const [minutes, setMinutes] = useState("10");

  if (!open) {
    return (
      <button type="button" className="btn-secondary min-h-12" onClick={() => setOpen(true)}>
        {t("workout.builder.open")}
      </button>
    );
  }

  const length = /^\d{1,3}$/.test(minutes.trim()) ? Number(minutes) : NaN;
  const lengthOk = length >= 1 && length <= MAX_EMOM_MINUTES;
  const ready = kind === "superset" ? picked.length >= 2 : picked.length >= 1 && lengthOk;
  const reset = () => {
    setOpen(false);
    setPicked([]);
  };

  return (
    <section aria-label={t("workout.builder.title")} className="flex flex-col gap-3 rounded-xl border border-accent bg-surface p-4">
      <h2 className="font-semibold">{t("workout.builder.title")}</h2>
      <div role="radiogroup" aria-label={t("workout.builder.kind")} className="flex gap-2">
        {(["superset", "emom"] as const).map((k) => (
          <button
            key={k}
            type="button"
            role="radio"
            aria-checked={kind === k}
            className={`min-h-10 flex-1 rounded-lg border-2 font-semibold ${kind === k ? "border-accent bg-accent text-accent-text" : "border-border"}`}
            onClick={() => setKind(k)}
          >
            {t(`workout.builder.${k}`)}
          </button>
        ))}
      </div>
      {kind === "emom" && (
        <label className="flex items-center justify-between gap-2 text-sm">
          {t("workout.builder.minutes")}
          <input
            className="field w-20 text-center"
            inputMode="numeric"
            value={minutes}
            onChange={(e) => setMinutes(e.target.value)}
            aria-invalid={!lengthOk}
          />
        </label>
      )}
      <div>
        <h3 className="text-sm font-semibold text-muted">{t("workout.builder.picked")}</h3>
        {picked.length === 0 ? (
          <p className="text-sm text-muted">{t("workout.builder.none")}</p>
        ) : (
          <ol className="flex flex-col gap-1">
            {picked.map((e, i) => (
              <li key={`${e.id}-${i}`} className="flex items-center justify-between gap-2">
                <span className="first-letter:uppercase">{t("workout.group.member", { letter: supersetLetter(i), name: e.name })}</span>
                <button
                  type="button"
                  className="h-9 w-9 text-lg text-muted"
                  aria-label={t("workout.builder.remove", { name: e.name })}
                  onClick={() => setPicked(picked.filter((_, j) => j !== i))}
                >
                  {"×"}
                </button>
              </li>
            ))}
          </ol>
        )}
      </div>
      <ExercisePicker title={t("workout.builder.pick")} onPick={(e) => setPicked([...picked, e])} />
      {!ready && (
        <p className="text-sm text-muted">{kind === "superset" ? t("workout.builder.needTwo") : t("workout.builder.needMinutes")}</p>
      )}
      <div className="flex gap-2">
        <button
          type="button"
          className="btn-primary flex-1"
          disabled={!ready}
          onClick={() => {
            onCreate(kind, picked.map((e) => e.id), kind === "emom" ? length : undefined);
            reset();
          }}
        >
          {t("workout.builder.create")}
        </button>
        <button type="button" className="btn-secondary" onClick={reset}>
          {t("workout.builder.cancel")}
        </button>
      </div>
    </section>
  );
}
