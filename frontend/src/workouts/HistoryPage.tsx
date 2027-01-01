import { useDeferredValue, useMemo, useState } from "react";
import { useTranslation } from "react-i18next";
import { Link, useLocation, useSearchParams } from "react-router";
import { normalise } from "../catalog/normalise";
import { addDays, mondayOf, workoutDay } from "../calendar/logic";
import { dayNumber, longDay, weekdayShort } from "../calendar/text";
import { federationName } from "../competitions/rulesets";
import { PageTitle, RowArrow } from "../shell/PageTitle";
import { durationText, isBackfilled, startedText } from "./elapsed";
import { type WorkoutSummary, useExerciseLookup, useWorkoutList } from "./hooks";

const KINDS = ["all", "program", "free", "competition"] as const;
type Kind = (typeof KINDS)[number];
/** Search results shown at once. */
const PAGE = 30;

const kindOf = ({ workout }: WorkoutSummary): Kind => {
  if (workout.ruleset !== null) return "competition";
  return workout.session_id === null ? "free" : "program";
};
const monthOf = (w: WorkoutSummary) => workoutDay(w.workout).slice(0, 7);

/** What the page shows lives in its address, so coming back from a Workout finds it as it was. */
function useFilters() {
  const [params, setParams] = useSearchParams();
  const set = (changes: Record<string, string | null>) =>
    setParams(
      (now) => {
        const next = new URLSearchParams(now);
        for (const [key, value] of Object.entries(changes)) {
          if (value) next.set(key, value);
          else next.delete(key);
        }
        return next;
      },
      { replace: true },
    );
  return [params, set] as const;
}

/** Past Workouts, one month at a time with its training days in view; a search looks through all of them. */
export function HistoryPage() {
  const { t } = useTranslation();
  const list = useWorkoutList().data;
  const exercises = useExerciseLookup();
  const [params, setFilters] = useFilters();
  const [query, setQuery] = useState(params.get("q") ?? "");
  const kind = KINDS.find((k) => k === params.get("kind")) ?? "all";
  const [limit, setLimit] = useState(PAGE);
  const wanted = normalise(useDeferredValue(query));

  const kinds = useMemo(() => new Set(list?.map(kindOf)), [list]);
  const ofKind = useMemo(() => (list ?? []).filter((w) => kind === "all" || kindOf(w) === kind), [list, kind]);
  const found = useMemo(() => {
    if (wanted === "") return null;
    const words = wanted.split(" ");
    return ofKind.filter(({ workout, exerciseIds }) => {
      const names = exerciseIds.map((id) => exercises.get(id)?.name ?? "");
      const text = normalise([...names, workout.note, workout.competition_name].filter(Boolean).join(" "));
      return words.every((word) => text.includes(word));
    });
  }, [ofKind, exercises, wanted]);

  return (
    <section className="flex flex-col gap-4 pt-2">
      <PageTitle>{t("nav.history")}</PageTitle>
      {list && list.length === 0 && <p className="text-muted">{t("workout.noWorkouts")}</p>}
      {list && list.length > 0 && (
        <>
          <Link to="/history/reps" className="flex min-h-14 items-center justify-between gap-3 border-y border-border py-2">
            <span>
              <span className="lift-name block">{t("reps.card.title")}</span>
              <span className="text-sm text-muted">{t("reps.recent.link")}</span>
            </span>
            <RowArrow />
          </Link>
          <input
            type="search"
            className="field"
            value={query}
            onChange={(e) => {
              setQuery(e.target.value);
              setFilters({ q: e.target.value });
              setLimit(PAGE);
            }}
            placeholder={t("history.search")}
            aria-label={t("history.search")}
            autoComplete="off"
            enterKeyHint="search"
          />
          {kinds.size > 1 && (
            <div role="group" aria-label={t("history.kinds")} className="flex flex-wrap gap-2">
              {KINDS.filter((k) => k === "all" || kinds.has(k)).map((k) => (
                <button
                  key={k}
                  type="button"
                  aria-pressed={kind === k}
                  className={`min-h-11 border px-3 text-sm font-medium ${kind === k ? "border-hot bg-hot-fill text-accent-text" : "border-border text-muted"}`}
                  onClick={() => setFilters({ kind: k === "all" ? null : k, day: null })}
                >
                  {t(`history.kind.${k}`)}
                </button>
              ))}
            </div>
          )}
          {found ? (
            <>
              <p role="status" className="text-sm text-muted">
                {t("history.found", { count: found.length })}
              </p>
              <Rows workouts={found.slice(0, limit)} />
              {found.length > limit && (
                <button type="button" className="btn-secondary" onClick={() => setLimit(limit + PAGE)}>
                  {t("notes.more")}
                </button>
              )}
            </>
          ) : (
            <Month workouts={ofKind} />
          )}
        </>
      )}
      <div className="flex flex-wrap gap-x-5 gap-y-2 pt-2 text-sm">
        <Link to="/workout/notes" className="text-accent underline">
          {t("notes.title")}
        </Link>
        <Link to="/workout/import-hevy" className="text-accent underline">
          {t("workout.importHevy")}
        </Link>
      </div>
    </section>
  );
}

/** A month: its totals, its days with the trained ones filled in, then its Workouts. Months without any are skipped. */
function Month({ workouts }: { workouts: WorkoutSummary[] }) {
  const { t, i18n } = useTranslation();
  const lang = i18n.language;
  const [params, setFilters] = useFilters();
  const chosen = params.get("month");
  const day = params.get("day");
  const months = useMemo(() => [...new Set(workouts.map(monthOf))].sort(), [workouts]);
  const month = chosen !== null && months.includes(chosen) ? chosen : months.at(-1);
  if (!month) return null;
  const index = months.indexOf(month);
  const mine = workouts.filter((w) => monthOf(w) === month);
  const byDay = new Map<string, WorkoutSummary[]>();
  for (const w of mine) byDay.set(workoutDay(w.workout), [...(byDay.get(workoutDay(w.workout)) ?? []), w]);
  const shown = day !== null && byDay.has(day) ? day : null;
  const first = mondayOf(`${month}-01`);
  const days = Array.from({ length: 42 }, (_, i) => addDays(first, i));
  const cells = days.slice(0, 7 * Math.ceil((days.lastIndexOf(days.filter((d) => d.startsWith(month)).at(-1)!) + 1) / 7));
  const name = new Intl.DateTimeFormat(lang, { month: "long", year: "numeric", timeZone: "UTC" }).format(new Date(`${month}-01T00:00:00Z`));
  const go = (to: number) => setFilters({ month: months[to] ?? null, day: null });
  const arrow = (to: number, label: string, path: string) => (
    <button type="button" aria-label={label} disabled={!months[to]} onClick={() => go(to)} className="grid size-12 place-items-center border border-border disabled:opacity-30">
      <svg viewBox="0 0 24 24" className="size-5" fill="none" stroke="currentColor" strokeWidth={2} aria-hidden="true">
        <path d={path} />
      </svg>
    </button>
  );
  return (
    <section aria-labelledby="history-month" className="flex flex-col gap-3">
      <div className="flex items-center justify-between gap-3">
        {arrow(index - 1, t("history.previousMonth"), "M15 5l-7 7 7 7")}
        <div className="text-center">
          <h2 id="history-month" className="lift-name">
            {name}
          </h2>
          <p className="text-sm text-muted">
            {t("history.workouts", { count: mine.length })} · {t("history.sets", { count: mine.reduce((sum, w) => sum + w.doneSets, 0) })}
          </p>
        </div>
        {arrow(index + 1, t("history.nextMonth"), "M9 5l7 7-7 7")}
      </div>
      <div role="group" aria-label={t("history.days")} className="grid grid-cols-7 gap-1 text-center">
        {days.slice(0, 7).map((d) => (
          <span key={d} aria-hidden="true" className="text-xs text-muted">
            {weekdayShort(d, lang)}
          </span>
        ))}
        {cells.map((d) => {
          const count = byDay.get(d)?.length ?? 0;
          if (!d.startsWith(month)) return <span key={d} />;
          if (count === 0) {
            return (
              <span key={d} aria-hidden="true" className="figure grid min-h-11 place-items-center text-lg text-muted">
                {dayNumber(d)}
              </span>
            );
          }
          return (
            <button
              key={d}
              type="button"
              aria-pressed={shown === d}
              aria-label={`${longDay(d, lang)} : ${t("history.workouts", { count })}`}
              className={`figure min-h-11 text-lg ${shown === null || shown === d ? "bg-hot-fill text-accent-text" : "bg-hot/25"}`}
              onClick={() => setFilters({ day: shown === d ? null : d })}
            >
              {dayNumber(d)}
            </button>
          );
        })}
      </div>
      <Rows workouts={shown ? byDay.get(shown)! : mine} />
    </section>
  );
}

function Rows({ workouts }: { workouts: WorkoutSummary[] }) {
  const { t, i18n } = useTranslation();
  const exercises = useExerciseLookup();
  const { pathname, search } = useLocation();
  if (workouts.length === 0) return null;
  return (
    <ul aria-label={t("workout.history")} className="flex flex-col divide-y divide-border border-y border-border">
      {workouts.map(({ workout, exerciseIds, doneSets }) => (
        <li key={workout.id}>
          <Link to={`/workout/${workout.id}`} state={{ back: pathname + search }} className="flex items-center justify-between gap-3 py-3">
            <span className="flex min-w-0 flex-col gap-0.5">
              <span className="font-semibold first-letter:uppercase">
                {workout.ruleset !== null
                  ? t("competition.listed", { name: workout.competition_name, federation: federationName(workout.ruleset) })
                  : startedText(workout, i18n.language)}
              </span>
              <span className="line-clamp-2 text-sm text-muted first-letter:uppercase">
                {exerciseIds.length === 0
                  ? t("workout.noExercises")
                  : exerciseIds.map((id) => exercises.get(id)?.name ?? t("workout.unknownExercise")).join(" · ")}
              </span>
              {workout.note && <span className="line-clamp-1 text-sm">{workout.note}</span>}
              <span className="text-xs text-muted">
                {t("workout.doneSets", { count: doneSets })}
                {durationText(workout, t) && ` · ${durationText(workout, t)}`}
                {workout.finished_at === null && ` · ${t(isBackfilled(workout) ? "past.toFill" : "workout.inProgress")}`}
              </span>
            </span>
            <RowArrow />
          </Link>
        </li>
      ))}
    </ul>
  );
}
