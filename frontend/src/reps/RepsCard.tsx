import { useTranslation } from "react-i18next";
import { Link } from "react-router";
import { Card } from "../progress/ProgressTab";
import { useExerciseLookup } from "../workouts/hooks";
import { isWarmup, setRows } from "../workouts/logic";
import type { LoadedBlock } from "../workouts/repo";
import { useReviewedSets } from "./hooks";
import { movementOf } from "./movement";

/** On a finished Workout: the working sets of the four lifts, each opening its reps. */
export function RepsCard({ workoutId, blocks }: { workoutId: string; blocks: readonly LoadedBlock[] }) {
  const { t } = useTranslation();
  const lookup = useExerciseLookup();
  const lifts = blocks.flatMap(({ block, sets }) => {
    const exercise = lookup.get(block.exercise_id);
    const rows = setRows(sets).filter(({ set }) => set.done_at !== null && set.drop_step === 0 && !isWarmup(set));
    return exercise && rows.length > 0 && movementOf(exercise, lookup) ? [{ id: block.id, name: exercise.name, rows }] : [];
  });
  const reviewed = useReviewedSets(lifts.flatMap((l) => l.rows.map(({ set }) => set.id))).data;
  if (lifts.length === 0) return null;
  return (
    <Card title={t("reps.card.title")}>
      <p className="text-sm text-muted">{t("reps.card.hint")}</p>
      <ul className="flex flex-col gap-3">
        {lifts.map(({ id, name, rows }) => (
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
    </Card>
  );
}
