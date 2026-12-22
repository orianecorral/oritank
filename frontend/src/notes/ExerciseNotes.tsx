import { useQuery } from "@tanstack/react-query";
import { useState } from "react";
import { useTranslation } from "react-i18next";
import { localDb } from "../db/local";
import { LOG_KEY, useLogWrite } from "../workouts/hooks";
import { Cues } from "./Cues";
import { NoteList } from "./parts";
import * as repo from "./repo";

const FIRST = 5;

/** On the Exercise Sheet: its Cues, then every note about it, newest first. */
export function ExerciseNotes({ exerciseId }: { exerciseId: string }) {
  const { t } = useTranslation();
  const write = useLogWrite();
  const [adding, setAdding] = useState(false);
  const [all, setAll] = useState(false);
  const notes = useQuery({
    queryKey: [...LOG_KEY, "notes", exerciseId],
    queryFn: () => repo.exerciseNotes(localDb, exerciseId),
    networkMode: "always", // reads IndexedDB, never the network
  });
  if (!notes.data) return null;
  const { cues, entries } = notes.data;
  return (
    <div className="flex flex-col gap-3">
      <Cues
        cues={cues}
        onAdd={adding ? (text) => write(() => repo.addCue(localDb, exerciseId, text, new Date())) : undefined}
        onClose={() => setAdding(false)}
      />
      {!adding && (
        <button type="button" className="btn-secondary self-start text-sm" onClick={() => setAdding(true)}>
          {t("notes.pin")}
        </button>
      )}
      {entries.length === 0 ? (
        <p className="text-sm text-muted">{t("notes.noneForExercise")}</p>
      ) : (
        <NoteList entries={all ? entries : entries.slice(0, FIRST)} label={t("notes.history")} />
      )}
      {!all && entries.length > FIRST && (
        <button type="button" className="self-start text-sm text-accent underline" onClick={() => setAll(true)}>
          {t("notes.showAll", { count: entries.length })}
        </button>
      )}
    </div>
  );
}
