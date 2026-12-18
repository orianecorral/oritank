import { useId, useState } from "react";
import { useTranslation } from "react-i18next";
import { ExercisePicker } from "./ExercisePicker";
import { type MatchResult, confirmAlias, createExercise, usePersonalWrite } from "./personal";
import type { CatalogExercise } from "./types";

/** Written name -> the Exercise id the import stores. */
export type Resolutions = Record<string, string>;

type Choice =
  | { kind: "pick"; exerciseId: string }
  | { kind: "other"; exercise: CatalogExercise | null }
  | { kind: "new" }
  | { kind: "variation"; parent: CatalogExercise | null };

/** Turn a choice into an Exercise id. Every path leaves an Alias, so the next import is exact. */
async function resolveChoice(written: string, name: string, choice: Choice): Promise<string> {
  if (choice.kind === "pick") return confirmAlias(choice.exerciseId, written);
  if (choice.kind === "other") return confirmAlias(choice.exercise!.id, written);
  const parentId = choice.kind === "variation" ? choice.parent!.id : null;
  const created = await createExercise({ name, parent_id: parentId });
  if (name !== written) await confirmAlias(created.id, written);
  return created.id;
}

function ReviewItem({ result, onResolved }: { result: MatchResult; onResolved: (id: string) => void }) {
  const { t } = useTranslation();
  const group = useId();
  // Nothing is preselected: a close match is only ever applied by the Athlete.
  const [choice, setChoice] = useState<Choice | null>(null);
  const [name, setName] = useState(result.name);
  const write = usePersonalWrite((c: Choice) => resolveChoice(result.name, name.trim(), c));
  const ready =
    choice !== null &&
    (choice.kind === "pick" || choice.kind === "other" || name.trim() !== "") &&
    (choice.kind !== "other" || choice.exercise !== null) &&
    (choice.kind !== "variation" || choice.parent !== null);

  return (
    <li className="flex flex-col gap-2 py-3">
      <fieldset className="flex flex-col gap-2">
        <legend className="font-semibold">{result.name}</legend>
        {result.candidates.length === 0 && <p className="text-sm text-muted">{t("matchReview.noCandidates")}</p>}
        {result.candidates.map((candidate) => (
          <label key={candidate.exercise_id} className="flex items-center gap-2">
            <input
              type="radio"
              name={group}
              checked={choice?.kind === "pick" && choice.exerciseId === candidate.exercise_id}
              onChange={() => setChoice({ kind: "pick", exerciseId: candidate.exercise_id })}
            />
            <span className="first-letter:uppercase">{candidate.name}</span>
          </label>
        ))}
        <label className="flex items-center gap-2">
          <input
            type="radio"
            name={group}
            checked={choice?.kind === "other"}
            onChange={() => setChoice({ kind: "other", exercise: null })}
          />
          {t("matchReview.other")}
        </label>
        <label className="flex items-center gap-2">
          <input
            type="radio"
            name={group}
            checked={choice?.kind === "new"}
            onChange={() => setChoice({ kind: "new" })}
          />
          {t("matchReview.newExercise")}
        </label>
        <label className="flex items-center gap-2">
          <input
            type="radio"
            name={group}
            checked={choice?.kind === "variation"}
            onChange={() => setChoice({ kind: "variation", parent: null })}
          />
          {t("matchReview.variationOf")}
        </label>
      </fieldset>
      {choice?.kind === "other" &&
        (choice.exercise ? (
          <p className="text-sm">
            <span className="inline-block font-medium first-letter:uppercase">{choice.exercise.name}</span>{" "}
            <button
              type="button"
              className="text-accent underline"
              onClick={() => setChoice({ kind: "other", exercise: null })}
            >
              {t("matchReview.change")}
            </button>
          </p>
        ) : (
          <ExercisePicker
            label={t("matchReview.search")}
            onPick={(exercise) => setChoice({ kind: "other", exercise })}
          />
        ))}
      {(choice?.kind === "new" || choice?.kind === "variation") && (
        <label className="flex flex-col gap-1 text-sm font-medium">
          {t("matchReview.name")}
          <input className="field" maxLength={200} value={name} onChange={(e) => setName(e.target.value)} />
        </label>
      )}
      {choice?.kind === "variation" &&
        (choice.parent ? (
          <p className="text-sm text-muted">
            {t("exerciseEdit.variationOfName", { name: choice.parent.name })}{" "}
            <button
              type="button"
              className="text-accent underline"
              onClick={() => setChoice({ kind: "variation", parent: null })}
            >
              {t("matchReview.change")}
            </button>
          </p>
        ) : (
          <ExercisePicker
            label={t("matchReview.parent")}
            onPick={(parent) => setChoice({ kind: "variation", parent })}
          />
        ))}
      {write.isError && (
        <p role="alert" className="text-sm text-danger">
          {t("matchReview.failed")}
        </p>
      )}
      <button
        type="button"
        className="btn-primary"
        disabled={!ready || write.isPending}
        onClick={() => write.mutate(choice!, { onSuccess: onResolved })}
      >
        {t("matchReview.confirm")}
      </button>
    </li>
  );
}

/**
 * The review screen every import shows for names the matcher could not settle.
 * It takes the `POST /api/exercises/match` result. Exact matches are applied as they are;
 * each other name needs the Athlete to pick a match or search the catalog, create a New Exercise or a
 * Variation of…, and confirming records an Alias. `onDone` gets every name's Exercise id.
 */
export function MatchReview({ results, onDone }: { results: MatchResult[]; onDone: (resolved: Resolutions) => void }) {
  const { t } = useTranslation();
  const [resolved, setResolved] = useState<Resolutions>(() =>
    Object.fromEntries(results.flatMap((r) => (r.exact ? [[r.name, r.exact.exercise_id]] : []))),
  );
  const exact = results.filter((r) => r.exact);
  const pending = results.filter((r) => !(r.name in resolved));
  const confirmed = results.filter((r) => !r.exact && r.name in resolved);

  return (
    <section className="flex flex-col gap-4">
      <h2 className="text-lg font-semibold">{t("matchReview.title")}</h2>
      {pending.length > 0 && (
        <ul aria-label={t("matchReview.toReview")} className="flex flex-col divide-y divide-border">
          {pending.map((result) => (
            <ReviewItem
              key={result.name}
              result={result}
              onResolved={(id) => setResolved((current) => ({ ...current, [result.name]: id }))}
            />
          ))}
        </ul>
      )}
      {exact.length + confirmed.length > 0 && (
        <ul aria-label={t("matchReview.matched")} className="flex flex-col gap-1 text-sm">
          {exact.map((r) => (
            <li key={r.name}>{t("matchReview.exact", { written: r.name, name: r.exact!.name })}</li>
          ))}
          {confirmed.map((r) => (
            <li key={r.name}>{t("matchReview.confirmed", { written: r.name })}</li>
          ))}
        </ul>
      )}
      <button
        type="button"
        className="btn-primary"
        disabled={pending.length > 0}
        onClick={() => onDone(resolved)}
      >
        {t("matchReview.continue")}
      </button>
    </section>
  );
}
