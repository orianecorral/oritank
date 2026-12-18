import { type ReactNode, useId, useState } from "react";
import { useTranslation } from "react-i18next";
import { ExercisePicker } from "./ExercisePicker";
import { ExercisePreview, VideoSearchLink } from "./ExercisePreview";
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

function ReviewItem({
  result,
  context,
  onResolved,
}: {
  result: MatchResult;
  context: ReactNode;
  onResolved: (id: string) => void;
}) {
  const { t } = useTranslation();
  const group = useId();
  // Nothing is preselected: a close match is only ever applied by the Athlete.
  const [choice, setChoice] = useState<Choice | null>(null);
  const [previewed, setPreviewed] = useState<string | null>(null);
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
        {context}
        <VideoSearchLink name={result.name} />
        {result.candidates.length === 0 && <p className="text-sm text-muted">{t("matchReview.noCandidates")}</p>}
        {result.candidates.map((candidate) => (
          <div key={candidate.exercise_id} className="flex flex-col gap-2">
            <div className="flex items-center justify-between gap-3">
              <label className="flex min-w-0 items-center gap-2">
                <input
                  type="radio"
                  name={group}
                  checked={choice?.kind === "pick" && choice.exerciseId === candidate.exercise_id}
                  onChange={() => setChoice({ kind: "pick", exerciseId: candidate.exercise_id })}
                />
                <span className="inline-block first-letter:uppercase">{candidate.name}</span>
              </label>
              <button
                type="button"
                aria-expanded={previewed === candidate.exercise_id}
                aria-label={t("matchReview.previewOf", { name: candidate.name })}
                className="shrink-0 px-2 py-1 text-sm text-accent underline"
                onClick={() =>
                  setPreviewed((open) => (open === candidate.exercise_id ? null : candidate.exercise_id))
                }
              >
                {previewed === candidate.exercise_id ? t("matchReview.hide") : t("matchReview.preview")}
              </button>
            </div>
            {previewed === candidate.exercise_id && (
              <ExercisePreview exerciseId={candidate.exercise_id} name={candidate.name} />
            )}
          </div>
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
          <>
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
            <ExercisePreview exerciseId={choice.exercise.id} name={choice.exercise.name} />
          </>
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

/** Make each name left a New Exercise, as written. Names already done stay done if one fails. */
async function keepAsWritten(names: string[], onResolved: (name: string, id: string) => void): Promise<void> {
  for (const name of names) onResolved(name, (await createExercise({ name })).id);
}

/**
 * The review screen every import shows for names the matcher could not settle.
 * It takes the `POST /api/exercises/match` result. Exact matches are applied as they are;
 * each other name needs the Athlete to pick a match or search the catalog, create a New Exercise or a
 * Variation of…, and confirming records an Alias. `onDone` gets every name's Exercise id.
 * `contextOf` shows where the file uses a name, to help recognise it.
 */
export function MatchReview({
  results,
  contextOf,
  onDone,
}: {
  results: MatchResult[];
  contextOf?: (name: string) => ReactNode;
  onDone: (resolved: Resolutions) => void;
}) {
  const { t } = useTranslation();
  const [resolved, setResolved] = useState<Resolutions>(() =>
    Object.fromEntries(results.flatMap((r) => (r.exact ? [[r.name, r.exact.exercise_id]] : []))),
  );
  const resolve = (name: string, id: string) => setResolved((current) => ({ ...current, [name]: id }));
  const keep = usePersonalWrite((names: string[]) => keepAsWritten(names, resolve));
  const exact = results.filter((r) => r.exact);
  const pending = results.filter((r) => !(r.name in resolved));
  const confirmed = results.filter((r) => !r.exact && r.name in resolved);

  return (
    <section className="flex flex-col gap-4">
      <h2 className="text-lg font-semibold">{t("matchReview.title")}</h2>
      {pending.length > 0 && (
        <div className="panel flex flex-col gap-2 p-4">
          <p className="text-sm text-muted">{t("matchReview.keepHint")}</p>
          <button
            type="button"
            className="btn-secondary"
            disabled={keep.isPending}
            onClick={() => keep.mutate(pending.map((r) => r.name))}
          >
            {keep.isPending ? t("matchReview.keeping") : t("matchReview.keepAll", { count: pending.length })}
          </button>
          {keep.isError && (
            <p role="alert" className="text-sm text-danger">
              {t("matchReview.failed")}
            </p>
          )}
        </div>
      )}
      {pending.length > 0 && !keep.isPending && (
        <ul aria-label={t("matchReview.toReview")} className="flex flex-col divide-y divide-border">
          {pending.map((result) => (
            <ReviewItem
              key={result.name}
              result={result}
              context={contextOf?.(result.name)}
              onResolved={(id) => resolve(result.name, id)}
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
