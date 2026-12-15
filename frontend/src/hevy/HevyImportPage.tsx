import { useMutation, useQueryClient } from "@tanstack/react-query";
import { type FormEvent, useState } from "react";
import { useTranslation } from "react-i18next";
import { Link } from "react-router";
import { MatchReview, type Resolutions } from "../catalog/MatchReview";
import { updateExercise } from "../catalog/personal";
import { syncCatalog } from "../catalog/sync";
import { LOAD_KINDS, type LoadKind } from "../catalog/types";
import { localDb } from "../db/local";
import { syncNow } from "../sync/sync";
import { formatNumber } from "../workouts/format";
import { LOG_KEY, useExerciseLookup } from "../workouts/hooks";
import { MAX_BODYWEIGHT_KG, parseDecimal } from "../workouts/logic";
import {
  type HevyImportResult,
  type HevyPreview,
  type LoadKindRow,
  REPORT_CODES,
  type ReportItem,
  importHevy,
  loadKindChanges,
  loadKindRows,
  previewHevy,
  readExport,
  refusalOf,
} from "./api";

function useDay() {
  const { i18n } = useTranslation();
  const format = new Intl.DateTimeFormat(i18n.language, { dateStyle: "medium" });
  return (day: string) => format.format(new Date(`${day}T12:00:00`));
}

/** What was not imported (or changed), grouped by kind, each line with its day and workout. */
function Report({ items }: { items: ReportItem[] }) {
  const { t } = useTranslation();
  const day = useDay();
  const line = (item: ReportItem) =>
    [
      item.date ? day(item.date) : null,
      item.workout,
      item.exercise,
      item.count > 1 ? t("hevy.times", { count: item.count }) : null,
    ]
      .filter(Boolean)
      .join(" · ");
  return (
    <section aria-labelledby="hevy-report" className="flex flex-col gap-3">
      <h2 id="hevy-report" className="text-lg font-semibold">
        {t("hevy.report")}
      </h2>
      {items.length === 0 && <p className="text-muted">{t("hevy.noReport")}</p>}
      {REPORT_CODES.filter((code) => items.some((i) => i.code === code)).map((code) => {
        const title = t(`hevy.reportCode.${code}`);
        const list = items.filter((i) => i.code === code);
        return (
          <div key={code} className="flex flex-col gap-1">
            <h3 className="font-semibold">{title}</h3>
            <ul aria-label={title} className="flex flex-col gap-0.5 text-sm text-muted">
              {list.map((item, i) => (
                <li key={i}>{line(item) || t("hevy.times", { count: item.count })}</li>
              ))}
            </ul>
          </div>
        );
      })}
    </section>
  );
}

type Ready = { rows: LoadKindRow[]; kinds: Record<string, LoadKind>; bodyweightKg: number | null };

/** The load kind of each resolved Exercise, and the one bodyweight for the whole history. */
function Confirm({
  preview,
  rows,
  pending,
  failed,
  onImport,
}: {
  preview: HevyPreview;
  rows: LoadKindRow[];
  pending: boolean;
  failed: string | null;
  onImport: (ready: Ready) => void;
}) {
  const { t, i18n } = useTranslation();
  const day = useDay();
  const [kinds, setKinds] = useState<Record<string, LoadKind>>(() =>
    Object.fromEntries(rows.map((r) => [r.exerciseId, r.current ?? r.hint ?? "external"])),
  );
  const [text, setText] = useState("");
  const [invalid, setInvalid] = useState(false);

  function submit(event: FormEvent) {
    event.preventDefault();
    let bodyweightKg: number | null = null;
    if (!preview.weigh_in) {
      const kg = parseDecimal(text, MAX_BODYWEIGHT_KG);
      if (kg === undefined || kg === null || kg <= 0) {
        setInvalid(true);
        return;
      }
      bodyweightKg = kg;
    }
    setInvalid(false);
    onImport({ rows, kinds, bodyweightKg });
  }

  return (
    <form onSubmit={submit} className="flex flex-col gap-4">
      <section aria-labelledby="hevy-kinds" className="flex flex-col gap-2">
        <h2 id="hevy-kinds" className="text-lg font-semibold">
          {t("hevy.loadKinds")}
        </h2>
        <p className="text-sm text-muted">{t("hevy.loadKindsIntro")}</p>
        {rows.map((row) => (
          <label key={row.exerciseId} className="flex flex-col gap-1">
            <span className="font-medium">{row.titles.join(" · ")}</span>
            <select
              className="field"
              value={kinds[row.exerciseId]}
              onChange={(e) => setKinds((k) => ({ ...k, [row.exerciseId]: e.target.value as LoadKind }))}
            >
              {LOAD_KINDS.map((kind) => (
                <option key={kind} value={kind}>
                  {t(`loadKind.${kind}`)}
                </option>
              ))}
            </select>
            {row.hint && (
              <span className="text-sm text-accent">{t("hevy.hevySays", { kind: t(`loadKind.${row.hint}`) })}</span>
            )}
          </label>
        ))}
      </section>
      <section aria-labelledby="hevy-bodyweight" className="flex flex-col gap-2">
        <h2 id="hevy-bodyweight" className="text-lg font-semibold">
          {t("hevy.bodyweight")}
        </h2>
        {preview.weigh_in ? (
          <p className="text-sm text-muted">
            {t("hevy.bodyweightKnown", {
              kg: formatNumber(preview.weigh_in.bodyweight_kg, i18n.language),
              date: day(preview.weigh_in.measured_on),
            })}
          </p>
        ) : (
          <>
            <p className="text-sm text-muted">{t("hevy.bodyweightHelp")}</p>
            <input
              className="field w-28"
              inputMode="decimal"
              value={text}
              onChange={(e) => setText(e.target.value)}
              aria-label={t("hevy.bodyweightLabel")}
              aria-invalid={invalid}
            />
            {invalid && (
              <p role="alert" className="text-sm text-danger">
                {t("hevy.bodyweightInvalid")}
              </p>
            )}
          </>
        )}
      </section>
      {failed && (
        <p role="alert" className="text-sm text-danger">
          {t(`hevy.refused.${failed}`)}
        </p>
      )}
      <button type="submit" className="btn-primary" disabled={pending}>
        {pending ? t("hevy.importing") : t("hevy.import", { count: preview.new })}
      </button>
    </form>
  );
}

/**
 * Hevy history import (#37): pick the JSON file of Hevy workouts, see what is new and what will
 * not be imported, review the Exercise names (`MatchReview`, which stores private Aliases),
 * check each Exercise's load kind (a change is a private Override) and give one bodyweight.
 * The server then writes the Workouts and the phone pulls them. Re-running adds nothing.
 */
export function HevyImportPage() {
  const { t } = useTranslation();
  const day = useDay();
  const queryClient = useQueryClient();
  const exercises = useExerciseLookup();
  const [data, setData] = useState<unknown>(null);
  const [preview, setPreview] = useState<HevyPreview | null>(null);
  const [resolutions, setResolutions] = useState<Resolutions | null>(null);
  const [result, setResult] = useState<HevyImportResult | null>(null);

  const read = useMutation({
    networkMode: "always",
    mutationFn: async (file: File) => {
      const parsed = await readExport(file);
      return { parsed, preview: await previewHevy(parsed) };
    },
    onSuccess: ({ parsed, preview }) => {
      setData(parsed);
      setPreview(preview);
      setResolutions(null);
    },
  });

  const run = useMutation({
    networkMode: "always",
    mutationFn: async ({ rows, kinds, bodyweightKg }: Ready) => {
      const changes = loadKindChanges(rows, kinds);
      for (const [id, kind] of changes) await updateExercise(id, { load_kind: kind });
      if (changes.size > 0) {
        await syncCatalog(localDb);
        await queryClient.invalidateQueries({ queryKey: ["catalog"] });
      }
      const outcome = await importHevy(data, resolutions!, bodyweightKg);
      await syncNow(localDb);
      await queryClient.invalidateQueries({ queryKey: LOG_KEY });
      return outcome;
    },
    onSuccess: setResult,
  });

  function reset() {
    setData(null);
    setPreview(null);
    setResolutions(null);
    setResult(null);
    read.reset();
    run.reset();
  }

  return (
    <section className="flex flex-col gap-4 pt-2">
      <Link to="/workout" className="text-sm text-muted">
        {t("workout.back")}
      </Link>
      <h1 className="text-2xl font-bold">{t("hevy.title")}</h1>

      {!preview && (
        <>
          <p className="text-muted">{t("hevy.intro")}</p>
          <label className="flex flex-col gap-1">
            <span className="font-semibold">{t("hevy.file")}</span>
            <input
              type="file"
              accept=".json,application/json"
              disabled={read.isPending}
              onChange={(e) => {
                const file = e.target.files?.[0];
                e.target.value = "";
                if (file) read.mutate(file);
              }}
            />
          </label>
          {read.isPending && <p className="text-muted">{t("hevy.reading")}</p>}
          {read.isError && (
            <p role="alert" className="text-sm text-danger">
              {t(`hevy.refused.${refusalOf(read.error)}`)}
            </p>
          )}
        </>
      )}

      {preview && !result && (
        <>
          <p className="font-semibold">
            {preview.new > 0 && preview.first_date && preview.last_date
              ? t("hevy.summary", { count: preview.new, first: day(preview.first_date), last: day(preview.last_date) })
              : t("hevy.nothingNew")}
          </p>
          {preview.already_imported > 0 && (
            <p className="text-sm text-muted">{t("hevy.alreadyImported", { count: preview.already_imported })}</p>
          )}
          <Report items={preview.report} />
          {preview.new > 0 &&
            (resolutions === null ? (
              <MatchReview results={preview.matches} onDone={setResolutions} />
            ) : (
              <Confirm
                preview={preview}
                rows={loadKindRows(preview.exercises, resolutions, exercises)}
                pending={run.isPending}
                failed={run.isError ? refusalOf(run.error) : null}
                onImport={(ready) => run.mutate(ready)}
              />
            ))}
        </>
      )}

      {result && (
        <>
          <p role="status" className="font-semibold">
            {t("hevy.done", { count: result.imported, sets: result.sets })}
          </p>
          {result.already_imported > 0 && (
            <p className="text-sm text-muted">{t("hevy.alreadyImported", { count: result.already_imported })}</p>
          )}
          <Report items={result.report} />
          <Link to="/workout" className="btn-primary text-center">
            {t("hevy.toWorkouts")}
          </Link>
        </>
      )}

      {preview && (
        <button type="button" className="btn-secondary" onClick={reset}>
          {t("hevy.another")}
        </button>
      )}
    </section>
  );
}
