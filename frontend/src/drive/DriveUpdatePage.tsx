import { useMutation, useQueryClient } from "@tanstack/react-query";
import { useState } from "react";
import { useTranslation } from "react-i18next";
import { Link, useParams } from "react-router";
import { MatchReview } from "../catalog/MatchReview";
import { localDb } from "../db/local";
import { NameInFile } from "../programs/DraftPreview";
import { dayTitle, describePrescription } from "../programs/format";
import { useExerciseLookup, useProgramData, useProgramWrite } from "../programs/hooks";
import { isDated } from "../programs/logic";
import { type Canon, type Change, type Line, isAhead, lineChanges, sameLine } from "../programs/revision";
import { DRIVE_QUERY, useRevision } from "./hooks";
import { settleNames, settleVersion, unsettled } from "./link";

type Outcome = { taken: number; toPlace: boolean };

/**
 * What the new version of the file changes, Session by Session, each with a box to tick. Nothing
 * reaches the Program before the button. What could lose something starts unticked: a Session the
 * Athlete edited in the app, and on the first comparison every one the Program already has. Those
 * that are behind are folded away.
 */
export function DriveUpdatePage() {
  const { programId = "" } = useParams();
  const { t } = useTranslation();
  const queryClient = useQueryClient();
  const write = useProgramWrite();
  const found = useRevision(programId);
  const program = useProgramData(programId).data;
  /** The Athlete's own choices, over the starting ones. */
  const [choices, setChoices] = useState<Record<string, boolean>>({});
  const [outcome, setOutcome] = useState<Outcome | null>(null);
  const settle = useMutation({
    networkMode: "always", // writes IndexedDB, never the network
    mutationFn: async ({ version, accepted, result }: { version: string; accepted: Set<string>; result: Outcome }) => {
      await write(() => settleVersion(localDb, version, accepted, new Date()));
      return result;
    },
    onSuccess: setOutcome,
  });

  if (found.isPending || program === undefined) return <p className="pt-4 text-muted">{t("common.loading")}</p>;
  if (outcome || !found.data || found.data.revision.changes.length === 0) {
    return (
      <section className="flex flex-col gap-4 pt-2">
        <h1 className="title">{t("drive.title")}</h1>
        <p role="status">{outcome?.taken ? t("drive.taken", { count: outcome.taken }) : t(outcome ? "drive.ignored" : "drive.upToDate")}</p>
        {outcome?.toPlace && (
          <Link to="/program" className="btn-secondary">
            {t("drive.place")}
          </Link>
        )}
        <Link to="/program" className="btn-primary">
          {t("drive.toProgram")}
        </Link>
      </section>
    );
  }

  const { link, draft, revision, canon } = found.data;
  const version = link.pending!.modified;
  const names = unsettled(draft);
  const { changes, locked } = revision;
  const first = link.known === null;
  const missing = (c: Change) => first && c.kind === "removed";
  const taken = (c: Change) => choices[c.key] ?? !(c.edited || c.past || (first && c.kind !== "added"));
  const accepted = changes.filter(taken);
  const next = changes.filter((c) => isAhead(c, first));
  const behind = changes.filter((c) => !isAhead(c, first));
  const dated = isDated(program?.sessions.map((s) => s.session) ?? []);

  const done = (list: Change[]) =>
    settle.mutate({
      version,
      accepted: new Set(list.map((c) => c.key)),
      result: { taken: list.length, toPlace: dated && list.some((c) => c.kind === "added") },
    });

  const byWeek = (list: Change[]) =>
    [...new Set(list.map((c) => c.week))].map((week) => (
      <section key={week} aria-label={t("program.week", { n: week })} className="flex flex-col gap-3">
        <h2 className="lift-name">{t("program.week", { n: week })}</h2>
        {list
          .filter((c) => c.week === week)
          .map((c) => (
            <ChangeCard
              key={c.key}
              change={c}
              canon={canon}
              missing={missing(c)}
              taken={taken(c)}
              onToggle={(on) => setChoices((all) => ({ ...all, [c.key]: on }))}
            />
          ))}
      </section>
    ));

  return (
    <section className="flex flex-col gap-4 pt-2">
      <Link to="/program" className="text-sm text-muted">
        {t("program.back")}
      </Link>
      <h1 className="title">{t("drive.updateTitle")}</h1>
      <p className="text-sm break-words text-muted">{link.file.name}</p>
      {names.length > 0 ? (
        <MatchReview
          key={version}
          results={names}
          contextOf={(name) => <NameInFile draft={draft} name={name} />}
          onDone={(resolutions) =>
            void settleNames(localDb, resolutions).then(() => queryClient.invalidateQueries({ queryKey: DRIVE_QUERY }))
          }
        />
      ) : (
        <>
          <p>{t(next.length === 0 ? "drive.nothingNew" : first ? "drive.chooseFirst" : "drive.choose")}</p>
          {locked > 0 && <p className="text-sm text-muted">{t("drive.locked", { count: locked })}</p>}
          {draft.attempts.length > 0 && <p className="text-sm text-muted">{t("drive.attempts")}</p>}
          {byWeek(next)}
          {behind.length > 0 && (
            <details className="flex flex-col">
              <summary className="min-h-11 cursor-pointer py-2.5 font-medium">{t("drive.behind", { count: behind.length })}</summary>
              <p className="pb-3 text-sm text-muted">{t("drive.behindHint")}</p>
              <div className="flex flex-col gap-4">{byWeek(behind)}</div>
            </details>
          )}
          {settle.isError && (
            <p role="alert" className="text-sm text-danger">
              {t("drive.applyFailed")}
            </p>
          )}
          <button type="button" className="btn-primary" disabled={accepted.length === 0 || settle.isPending} onClick={() => done(accepted)}>
            {t("drive.apply", { count: accepted.length })}
          </button>
          <button type="button" className="btn-secondary" disabled={settle.isPending} onClick={() => done([])}>
            {t("drive.ignore")}
          </button>
          <p className="text-sm text-muted">{t("drive.ignoreHint")}</p>
        </>
      )}
    </section>
  );
}

type CardProps = {
  change: Change;
  canon: Canon;
  /** On the first comparison: in the Program, not in the file. */
  missing: boolean;
  taken: boolean;
  onToggle: (on: boolean) => void;
};

function ChangeCard({ change, canon, missing, taken, onToggle }: CardProps) {
  const { t } = useTranslation();
  const { before, after, kind } = change;
  const title = dayTitle(t, change.place, (after ?? before)!.name);
  const lines = lineChanges(before?.lines ?? [], after?.lines ?? [], canon);
  const same = lines.filter((l) => l.before && l.after && sameLine(l.before, l.after, canon));
  const linesKept = kind === "changed" && same.length === lines.length;
  return (
    <article aria-label={title} className={`panel flex flex-col gap-3 p-4 ${taken ? "border-l-4 border-l-hot" : ""}`}>
      <label className="flex min-h-11 items-center gap-3">
        <input type="checkbox" className="h-6 w-6 shrink-0 accent-[var(--color-hot)]" checked={taken} onChange={(e) => onToggle(e.target.checked)} />
        <span className="min-w-0">
          <span className="block font-semibold">{title}</span>
          <span className="block text-sm text-accent">{t(missing ? "drive.kind.missing" : `drive.kind.${kind}`)}</span>
        </span>
      </label>
      {kind === "removed" && (change.past || missing) && <p className="text-sm">{t(change.past ? "drive.pastRemoved" : "drive.missingHint")}</p>}
      {kind === "changed" && change.past && <p className="text-sm">{t("drive.pastChanged")}</p>}
      {kind === "added" && change.past && <p className="text-sm">{t("drive.pastAdded")}</p>}
      {change.edited && <p className="text-sm">{t(`drive.edited.${kind}`)}</p>}
      {linesKept && <p className="text-sm text-muted">{t(before!.name === after!.name ? "drive.reordered" : "drive.renamed", { name: before!.name ?? "—" })}</p>}
      {!linesKept && (
        <ul className="flex flex-col gap-2 text-sm">
          {lines
            .filter((l) => !same.includes(l))
            .map((l, i) => (
              <LineRow key={i} before={l.before} after={l.after} whole={kind !== "changed"} />
            ))}
        </ul>
      )}
      {same.length > 0 && !linesKept && <p className="text-sm text-muted">{t("drive.same", { count: same.length })}</p>}
    </article>
  );
}

/** One Exercise: what it was, crossed out, then what it becomes. `whole`: the Session itself comes or goes. */
function LineRow({ before, after, whole }: { before: Line | null; after: Line | null; whole: boolean }) {
  const { t, i18n } = useTranslation();
  const exercises = useExerciseLookup();
  const exercise = exercises.get((after ?? before)!.exercise_id);
  const text = (l: Line) =>
    describePrescription(l, exercise?.load_kind ?? "external", l.load_kg === null ? null : { min: l.load_kg, max: null }, t, i18n.language);
  const was = before && text(before);
  const is = after && text(after);
  return (
    <li>
      <span className="block font-medium first-letter:uppercase">
        {exercise?.name ?? t("workout.unknownExercise")}
        {!whole && !before && <span className="text-accent"> · {t("drive.lineAdded")}</span>}
        {!whole && !after && <span className="text-accent"> · {t("drive.lineRemoved")}</span>}
      </span>
      {was && was !== is && (whole ? <span className="block text-muted">{was}</span> : <del className="block text-muted">{was}</del>)}
      {is && <span className="block">{is}</span>}
      {after?.note && after.note !== before?.note && <span className="block whitespace-pre-line text-muted">{after.note}</span>}
      {before?.note && after && !after.note && <span className="block text-muted">{t("drive.noteRemoved")}</span>}
    </li>
  );
}
