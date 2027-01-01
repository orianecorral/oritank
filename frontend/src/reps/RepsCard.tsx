import { useTranslation } from "react-i18next";
import { Link } from "react-router";
import { Card } from "../progress/ProgressTab";
import { useExerciseLookup } from "../workouts/hooks";
import { isWarmup, setRows } from "../workouts/logic";
import type { LoadedBlock } from "../workouts/repo";
import { useReviewedSets } from "./hooks";
import { movementOf } from "./movement";

type Props = {
  workoutId: string;
  blocks: readonly LoadedBlock[];
  title: string;
  /** Under the title, and a way to the sets whose movement the name does not tell. */
  full?: boolean;
};

/** A Workout's working sets, each opening its reps: the four lifts first, other Exercises folded. */
export function RepsCard({ workoutId, blocks, title, full = false }: Props) {
  const { t } = useTranslation();
  const lookup = useExerciseLookup();
  const all = blocks.flatMap(({ block, sets }) => {
    const exercise = lookup.get(block.exercise_id);
    const rows = setRows(sets).filter(({ set }) => set.done_at !== null && set.drop_step === 0 && !isWarmup(set));
    return exercise && rows.length > 0 ? [{ id: block.id, name: exercise.name, rows, known: movementOf(exercise, lookup) !== null }] : [];
  });
  const reviewed = useReviewedSets(all.flatMap((l) => l.rows.map(({ set }) => set.id))).data;
  const lifts = all.filter((l) => l.known);
  const others = all.filter((l) => !l.known);
  if (lifts.length === 0 && (!full || others.length === 0)) return null;

  const list = (some: typeof all) => (
      <ul className="flex flex-col gap-3">
        {some.map(({ id, name, rows }) => (
          <li key={id} className="flex flex-col gap-1.5">
            <span className="text-sm font-medium first-letter:uppercase">{name}</span>
            <span className="flex flex-wrap gap-2">
              {rows.map(({ set, number }) => {
                const side = set.side ? ` ${t(`workout.side.${set.side}`)}` : "";
                const done = reviewed?.has(set.id);
                return (
                  <Link
                    key={set.id}
                    to={`/workout/${workoutId}/reps/${set.id}`}
                    className={`figure grid h-12 min-w-12 place-items-center border px-2 text-2xl ${done ? "border-hot bg-hot-fill text-accent-text" : "border-border"}`}
                    aria-label={t(done ? "reps.card.setDone" : "reps.card.set", { name, n: number, side })}
                  >
                    {`${number}${side}`}
                  </Link>
                );
              })}
            </span>
          </li>
        ))}
      </ul>
  );
  return (
    <Card title={title}>
      {full && <p className="text-sm text-muted">{t("reps.card.hint")}</p>}
      {lifts.length > 0 && list(lifts)}
      {full && others.length > 0 && (
        <details>
          <summary className="flex min-h-11 cursor-pointer items-center text-sm text-accent underline">{t("reps.card.others")}</summary>
          {list(others)}
        </details>
      )}
    </Card>
  );
}
