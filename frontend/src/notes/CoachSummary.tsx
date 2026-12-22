import { useState } from "react";
import { useTranslation } from "react-i18next";
import type { TFunction } from "i18next";
import type { CatalogExercise } from "../catalog/types";
import { durationText } from "../workouts/elapsed";
import { describeSet } from "../workouts/format";
import { setRows } from "../workouts/logic";
import type { LoadedWorkout } from "../workouts/repo";
import type { WorkoutBlock } from "../workouts/types";
import { dayOf, setNotes } from "./repo";
import { longDay, tagName } from "./text";

type Input = LoadedWorkout & {
  exercises: ReadonlyMap<string, CatalogExercise>;
  /** What the block's Prescription asked for, in a line, and the coach's note on it. */
  askedOf: (block: WorkoutBlock) => { target: string | null; coach: string | null };
};

/** The Workout as a plain message for the coach: asked, done and what the Athlete says of it. */
export function coachText({ workout, blocks, exercises, askedOf }: Input, t: TFunction, language: string): string {
  const lines = [[longDay(dayOf(workout), language), durationText(workout, t)].filter(Boolean).join(" · ")];
  if (workout.note) lines.push(workout.note);
  for (const { block, sets } of blocks) {
    const exercise = exercises.get(block.exercise_id);
    const kind = exercise?.load_kind ?? "external";
    const done = setRows(sets)
      .filter(({ set }) => set.done_at !== null)
      .map(({ set }) => describeSet(kind, set, t, language) + (set.side ? ` ${t(`workout.side.${set.side}`)}` : ""));
    const { target, coach } = askedOf(block);
    lines.push("", (exercise?.name ?? t("workout.unknownExercise")).toUpperCase());
    if (target) lines.push(t("workout.target.line", { target }));
    if (coach) lines.push(`${t("notes.coach")} : ${coach}`);
    lines.push(done.length > 0 ? t("notes.share.done", { sets: done.join(", ") }) : t("notes.share.nothing"));
    const mine = [block.note, block.tags.map((tag) => tagName(tag, t)).join(", ")].filter(Boolean).join(" · ");
    if (mine) lines.push(t("notes.share.mine", { text: mine }));
    for (const n of setNotes(sets)) {
      lines.push(`${t("notes.setShort", { n: n.number, side: n.side ? ` ${t(`workout.side.${n.side}`)}` : "" })} : ${n.text}`);
    }
  }
  return lines.join("\n");
}

/** On a finished Workout: opens the phone's share menu with the message, or copies it. */
export function ShareWithCoach({ text }: { text: () => string }) {
  const { t } = useTranslation();
  const [state, setState] = useState<"copied" | "failed" | null>(null);
  async function share() {
    if (typeof navigator.share === "function") {
      try {
        await navigator.share({ text: text() });
        return;
      } catch (error) {
        if (error instanceof DOMException && error.name === "AbortError") return; // the menu was closed
      }
    }
    try {
      await navigator.clipboard.writeText(text());
      setState("copied");
    } catch {
      setState("failed");
    }
  }
  return (
    <div className="flex flex-col gap-1">
      <button type="button" className="btn-secondary" onClick={() => void share()}>
        {t("notes.share.button")}
      </button>
      {state && (
        <p role="status" className="text-sm text-muted">
          {t(`notes.share.${state}`)}
        </p>
      )}
    </div>
  );
}
