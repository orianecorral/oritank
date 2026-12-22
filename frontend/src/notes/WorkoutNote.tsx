import { useState } from "react";
import { useTranslation } from "react-i18next";
import type { Workout } from "../workouts/types";
import { AutoText } from "./AutoText";

/** The note on the whole Workout: a button until there is one. Hevy's descriptions land here. */
export function WorkoutNote({ workout }: { workout: Workout }) {
  const { t } = useTranslation();
  const [opened, setOpened] = useState(false);
  if (!workout.note && !opened) {
    return (
      <button type="button" className="btn-secondary self-start text-sm" onClick={() => setOpened(true)}>
        {t("notes.workoutAdd")}
      </button>
    );
  }
  return (
    <section className="flex flex-col gap-2">
      <h2 className="lift-name">{t("notes.workout")}</h2>
      <AutoText
        autoFocus={opened}
        value={workout.note ?? ""}
        label={t("notes.workout")}
        placeholder={t("notes.workoutPlaceholder")}
        target={{ kind: "workout", id: workout.id }}
      />
    </section>
  );
}
