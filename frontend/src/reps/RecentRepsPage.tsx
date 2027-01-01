import { useTranslation } from "react-i18next";
import { Link } from "react-router";
import { startedText } from "../workouts/elapsed";
import { useExerciseLookup } from "../workouts/hooks";
import { isWarmup } from "../workouts/logic";
import { useRecentWorkouts } from "./hooks";
import { movementOf } from "./movement";
import { RepsCard } from "./RepsCard";

const WORKOUTS = 12;

/** From History: the latest Workouts' sets of the four lifts, to pick the one that was filmed. */
export function RecentRepsPage() {
  const { t, i18n } = useTranslation();
  const lookup = useExerciseLookup();
  const recent = useRecentWorkouts(WORKOUTS).data;
  const shown = recent?.filter(({ blocks }) =>
    blocks.some(
      ({ block, sets }) => movementOf(lookup.get(block.exercise_id), lookup) && sets.some((s) => s.done_at !== null && s.drop_step === 0 && !isWarmup(s)),
    ),
  );
  return (
    <section className="flex flex-col gap-4 pt-2">
      <div>
        <Link to="/history" className="text-sm text-muted">
          {t("reps.recent.back")}
        </Link>
        <h1 className="title">{t("reps.card.title")}</h1>
      </div>
      <p>{t("reps.recent.hint")}</p>
      {shown?.length === 0 && <p className="text-muted">{t("reps.recent.none")}</p>}
      {shown?.map(({ workout, blocks }) => (
        <RepsCard key={workout.id} workoutId={workout.id} blocks={blocks} title={workout.competition_name ?? startedText(workout, i18n.language)} />
      ))}
    </section>
  );
}
