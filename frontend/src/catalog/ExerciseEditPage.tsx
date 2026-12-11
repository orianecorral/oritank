import { type FormEvent, useState } from "react";
import { useTranslation } from "react-i18next";
import { Link, useNavigate, useParams } from "react-router";
import { ApiError } from "../api/client";
import { ExercisePicker } from "./ExercisePicker";
import {
  type ExerciseChanges,
  type NewExercise,
  createExercise,
  mergeExercise,
  personalised,
  updateExercise,
  usePersonalWrite,
} from "./personal";
import { type CatalogExercise, type EditableField, LOAD_KINDS, type LoadKind } from "./types";
import { useCatalog, useCatalogSync } from "./useCatalog";

type Draft = { name: string; tags: string; loadKind: LoadKind; loadStep: string; unilateral: boolean };

const splitTags = (text: string) =>
  [...new Set(text.split(",").map((tag) => tag.trim()).filter(Boolean))].sort();

function draftOf(exercise: CatalogExercise | null): Draft {
  return {
    name: exercise?.name ?? "",
    tags: exercise?.tags.join(", ") ?? "",
    loadKind: exercise?.load_kind ?? "external",
    loadStep: String(exercise?.load_step ?? 2.5),
    unilateral: exercise?.unilateral ?? false,
  };
}

/** Only what the Athlete changed, so untouched fields keep following the catalog or parent. */
function changesOf(draft: Draft, before: Draft): ExerciseChanges {
  const changes: ExerciseChanges = {};
  if (draft.name.trim() !== before.name) changes.name = draft.name.trim();
  if (splitTags(draft.tags).join() !== splitTags(before.tags).join()) changes.tags = splitTags(draft.tags);
  if (draft.loadKind !== before.loadKind) changes.load_kind = draft.loadKind;
  if (Number(draft.loadStep) !== Number(before.loadStep)) changes.load_step = Number(draft.loadStep);
  if (draft.unilateral !== before.unilateral) changes.unilateral = draft.unilateral;
  return changes;
}

function errorKey(error: unknown): string {
  return error instanceof ApiError && error.status === 422 ? "exerciseEdit.invalid" : "exerciseEdit.failed";
}

function ExerciseForm({ exercise, exercises }: { exercise: CatalogExercise | null; exercises: CatalogExercise[] }) {
  const { t } = useTranslation();
  const navigate = useNavigate();
  const initial = draftOf(exercise);
  const [draft, setDraft] = useState(initial);
  const [parent, setParent] = useState<CatalogExercise | null>(null);
  const [mergeTarget, setMergeTarget] = useState<CatalogExercise | null>(null);
  const save = usePersonalWrite((changes: ExerciseChanges) =>
    exercise ? updateExercise(exercise.id, changes) : createExercise(changes as NewExercise),
  );
  const reset = usePersonalWrite((field: EditableField) => updateExercise(exercise!.id, { [field]: null }));
  const merge = usePersonalWrite((into: string) => mergeExercise(exercise!.id, into));

  const shownParent = exercise?.parent_id ? exercises.find((e) => e.id === exercise.parent_id) : parent;
  const inherited = (field: EditableField) =>
    exercise?.custom && exercise.parent_id && (exercise.inherits as string[]).includes(field);
  const resettable = exercise ? personalised(exercise) : [];
  const set = (patch: Partial<Draft>) => setDraft((current) => ({ ...current, ...patch }));
  // A new Variation starts from its parent's values; only fields changed afterwards detach.
  function pickParent(picked: CatalogExercise) {
    const { tags, loadKind, loadStep } = draftOf(picked);
    setParent(picked);
    set({ tags, loadKind, loadStep });
  }

  function submit(event: FormEvent) {
    event.preventDefault();
    if (exercise) {
      const changes = changesOf(draft, initial);
      if (Object.keys(changes).length === 0) return navigate("/exercises");
      save.mutate(changes, { onSuccess: () => navigate("/exercises") });
      return;
    }
    // A new Variation only sends the fields the Athlete set, so the rest follows the parent.
    const body: NewExercise = { ...changesOf(draft, draftOf(parent)), name: draft.name.trim() };
    if (parent) body.parent_id = parent.id;
    save.mutate(body, { onSuccess: () => navigate("/exercises") });
  }

  function resetButton(field: EditableField) {
    if (!resettable.includes(field)) return null;
    return (
      <button type="button" className="self-start text-sm text-accent underline" onClick={() => reset.mutate(field)}>
        {exercise!.custom ? t("exerciseEdit.followParent") : t("exerciseEdit.reset")}
      </button>
    );
  }

  const hint = (field: EditableField) =>
    inherited(field) ? <span className="-mt-3 text-xs text-muted">{t("exerciseEdit.inherited")}</span> : null;

  return (
    <div className="flex flex-col gap-6">
      <form onSubmit={submit} className="flex flex-col gap-4">
        {shownParent && (
          <p className="text-sm text-muted">{t("exerciseEdit.variationOfName", { name: shownParent.name })}</p>
        )}
        {!exercise && !parent && (
          <fieldset className="flex flex-col gap-1 text-sm font-medium">
            <legend>{t("exerciseEdit.variationOf")}</legend>
            <ExercisePicker label={t("exerciseEdit.variationOf")} onPick={pickParent} />
          </fieldset>
        )}
        {!exercise && parent && (
          <button type="button" className="self-start text-sm text-accent underline" onClick={() => setParent(null)}>
            {t("exerciseEdit.notAVariation")}
          </button>
        )}
        <label className="flex flex-col gap-1 text-sm font-medium">
          {t("exerciseEdit.name")}
          <input
            className="field"
            required
            maxLength={200}
            value={draft.name}
            onChange={(e) => set({ name: e.target.value })}
          />
        </label>
        {resetButton("name")}
        <label className="flex flex-col gap-1 text-sm font-medium">
          {t("exerciseEdit.tags")}
          <input className="field" value={draft.tags} onChange={(e) => set({ tags: e.target.value })} />
        </label>
        <span className="-mt-3 text-xs text-muted">{t("exerciseEdit.tagsHint")}</span>
        {hint("tags")}
        {resetButton("tags")}
        <label className="flex flex-col gap-1 text-sm font-medium">
          {t("exerciseEdit.loadKind")}
          <select
            className="field"
            value={draft.loadKind}
            onChange={(e) => set({ loadKind: e.target.value as LoadKind })}
          >
            {LOAD_KINDS.map((kind) => (
              <option key={kind} value={kind}>
                {t(`loadKind.${kind}`)}
              </option>
            ))}
          </select>
        </label>
        {hint("load_kind")}
        {resetButton("load_kind")}
        <label className="flex flex-col gap-1 text-sm font-medium">
          {t("exerciseEdit.loadStep")}
          <input
            className="field"
            type="number"
            inputMode="decimal"
            min={0}
            max={100}
            step="any"
            required
            value={draft.loadStep}
            onChange={(e) => set({ loadStep: e.target.value })}
          />
        </label>
        {hint("load_step")}
        {resetButton("load_step")}
        <label className="flex items-center gap-2 text-sm font-medium">
          <input
            type="checkbox"
            checked={draft.unilateral}
            onChange={(e) => set({ unilateral: e.target.checked })}
          />
          {t("exerciseEdit.unilateral")}
        </label>
        {resetButton("unilateral")}
        {(save.isError || reset.isError) && (
          <p role="alert" className="text-sm text-danger">
            {t(errorKey(save.error ?? reset.error))}
          </p>
        )}
        <button className="btn-primary" type="submit" disabled={save.isPending}>
          {t("exerciseEdit.save")}
        </button>
        <Link to="/exercises" className="btn-secondary text-center">
          {t("exerciseEdit.cancel")}
        </Link>
      </form>

      {exercise && (
        <section className="flex flex-col gap-2">
          <h2 className="text-lg font-semibold">{t("exerciseEdit.mergeInto")}</h2>
          <p className="text-sm text-muted">{t("exerciseEdit.mergeHelp")}</p>
          {mergeTarget ? (
            <div className="flex flex-col gap-2">
              <p className="text-sm">
                {t("exerciseEdit.mergeConfirm", { from: exercise.name, into: mergeTarget.name })}
              </p>
              {merge.isError && (
                <p role="alert" className="text-sm text-danger">
                  {t(errorKey(merge.error))}
                </p>
              )}
              <button
                type="button"
                className="btn-primary"
                disabled={merge.isPending}
                onClick={() => merge.mutate(mergeTarget.id, { onSuccess: () => navigate("/exercises") })}
              >
                {t("exerciseEdit.mergeSubmit")}
              </button>
              <button type="button" className="btn-secondary" onClick={() => setMergeTarget(null)}>
                {t("exerciseEdit.cancel")}
              </button>
            </div>
          ) : (
            <ExercisePicker label={t("exerciseEdit.mergeInto")} exclude={[exercise.id]} onPick={setMergeTarget} />
          )}
        </section>
      )}
    </div>
  );
}

/** `/exercises/new` and `/exercises/:id/edit`. */
export function ExerciseEditPage() {
  const { t } = useTranslation();
  const { id } = useParams();
  const catalog = useCatalog();
  useCatalogSync();
  const exercises = catalog.data?.exercises ?? [];
  const exercise = id ? (exercises.find((e) => e.id === id) ?? null) : null;

  let body;
  if (!catalog.data) body = <p className="text-muted">{t("common.loading")}</p>;
  else if (id && !exercise) body = <p className="text-muted">{t("exerciseEdit.notFound")}</p>;
  else
    body = (
      // Re-initialise the form when the synced catalog brings new values (after a reset).
      <ExerciseForm key={exercise ? JSON.stringify(exercise) : "new"} exercise={exercise} exercises={exercises} />
    );

  return (
    <section className="flex flex-col gap-4 pt-2">
      <h1 className="text-2xl font-bold">{id ? t("exerciseEdit.editTitle") : t("exerciseEdit.newTitle")}</h1>
      {body}
    </section>
  );
}
