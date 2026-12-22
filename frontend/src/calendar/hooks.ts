import { useQuery } from "@tanstack/react-query";
import { useCallback, useMemo } from "react";
import { useTranslation } from "react-i18next";
import { localDb } from "../db/local";
import type { ProgramView } from "../programs/hooks";
import { LOG_KEY, useExerciseLookup, useWorkoutList } from "../workouts/hooks";
import { type Calendar, type CalendarItem, buildCalendar } from "./logic";
import { listEntries } from "./repo";
import { sessionName } from "./text";

export function useDayEntries() {
  return useQuery({
    queryKey: [...LOG_KEY, "dayEntries"],
    queryFn: () => listEntries(localDb),
    networkMode: "always", // reads IndexedDB, never the network
  });
}

/** The active Program on real days; null while the phone's database is being read. */
export function useCalendar(view: ProgramView): Calendar | null {
  const workouts = useWorkoutList().data;
  const entries = useDayEntries().data;
  return useMemo(
    () => (workouts && entries ? buildCalendar({ ...view, workouts: workouts.map((w) => w.workout), entries }) : null),
    [view, workouts, entries],
  );
}

/** What an item is called: its Session's name, the Exercises of a Workout started on its own, the activity. */
export function useItemTitle(goalName: string | null): (item: CalendarItem) => string {
  const { t } = useTranslation();
  const exercises = useExerciseLookup();
  const workouts = useWorkoutList().data;
  return useCallback(
    (item) => {
      if (item.placed) return sessionName(item.placed.session, t);
      if (item.entry) return item.entry.title ?? "";
      if (item.kind === "goal") return goalName ?? t("calendar.goal");
      if (item.workout?.competition_name) return item.workout.competition_name;
      const ids = workouts?.find((w) => w.workout.id === item.id)?.exerciseIds ?? [];
      const names = ids.map((id) => exercises.get(id)?.name).filter((n) => n !== undefined);
      return names.length > 0 ? names.join(", ") : t("calendar.freeWorkout");
    },
    [t, exercises, workouts, goalName],
  );
}
