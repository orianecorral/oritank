import { type ReactNode, useId, useMemo, useState } from "react";
import { useTranslation } from "react-i18next";
import { Link, useSearchParams } from "react-router";
import { HealthPart } from "../health/HealthPart";
import { useHealthDays } from "../health/hooks";
import { useCatalog } from "../catalog/useCatalog";
import { formatNumber } from "../workouts/format";
import { useExerciseLookup } from "../workouts/hooks";
import { PageTitle } from "../shell/PageTitle";
import { Bars, LineChart } from "./charts";
import { dayOf, showDate, showLoad, showRelative } from "./format";
import { useProgress } from "./hooks";
import {
  bestRealTotal,
  bodyweightLine,
  DEFAULT_RANGE,
  type ExerciseCard,
  estimatedTotal,
  exerciseCard,
  hardSetsByWeek,
  type Range,
  rangeStart,
} from "./logic";
import { RangePicker } from "./RangePicker";

export function Card({ title, children, tone = "panel scroll-in" }: { title: ReactNode; children: ReactNode; tone?: string }) {
  const id = useId();
  return (
    <section aria-labelledby={id} className={`flex flex-col gap-2 p-4 ${tone}`}>
      <h2 id={id} className="lift-name first-letter:uppercase">
        {title}
      </h2>
      {children}
    </section>
  );
}

function Row({ label, children }: { label: string; children: ReactNode }) {
  return (
    <>
      <dt className="text-muted">{label}</dt>
      <dd className="figure text-right text-xl leading-6">{children}</dd>
    </>
  );
}

const PARTS = ["strength", "volume", "bodyweight", "health"] as const;

/** The Progress tab, one part at a time: Competition Lifts and the Total, weekly hard sets per Tag, bodyweight, or what the watch measured. */
export function ProgressTab() {
  const { t, i18n } = useTranslation();
  const language = i18n.language;
  const [range, setRange] = useState<Range>(DEFAULT_RANGE);
  const [params, setParams] = useSearchParams();
  const health = useHealthDays().data;
  // No watch, no tab for it.
  const parts = PARTS.filter((p) => p !== "health" || (health && health.length > 0));
  const part = parts.find((p) => p === params.get("part")) ?? "strength";
  const progress = useProgress();
  const catalog = useCatalog();
  const lookup = useExerciseLookup();
  const lifts = useMemo(() => (catalog.data?.exercises ?? []).filter((e) => e.is_competition_lift), [catalog.data]);

  const snapshot = progress.data;
  const view = useMemo(() => {
    if (!snapshot) return null;
    const now = new Date();
    const start = rangeStart(range, now);
    const cards = lifts.map((e) => exerciseCard(e, snapshot.data, now, start));
    return {
      liftGroups: snapshot.liftGroups,
      cards,
      estimated: estimatedTotal(cards, snapshot.liftGroups),
      real: bestRealTotal(snapshot.data.competitions, lookup, snapshot.liftGroups),
      hard: hardSetsByWeek(snapshot.data, lookup, start, now),
      bodyweight: bodyweightLine(snapshot.data.weighIns, start),
    };
  }, [snapshot, lifts, lookup, range]);

  if (!view) return <p className="pt-2 text-muted">{t("common.loading")}</p>;
  type View = NonNullable<typeof view>;
  const nameOf = (id: string) => lookup.get(id)?.name ?? t("workout.unknownExercise");

  return (
    <section className="flex flex-col gap-4 pt-2">
      <PageTitle>{t("nav.progress")}</PageTitle>
      <div className="flex flex-col gap-2">
        <div role="group" aria-label={t("progress.parts")} className="grid auto-cols-fr grid-flow-col border border-border">
          {parts.map((p) => (
            <button
              key={p}
              type="button"
              aria-pressed={part === p}
              className={`min-h-12 text-sm font-bold ${part === p ? "bg-hot-fill text-accent-text" : "text-muted"}`}
              onClick={() => setParams(p === "strength" ? {} : { part: p }, { replace: true })}
            >
              {t(`progress.part.${p}`)}
            </button>
          ))}
        </div>
        <RangePicker value={range} onChange={setRange} />
      </div>

      {part === "strength" && strength(view)}
      {part === "volume" && volume(view)}
      {part === "bodyweight" && bodyweight(view)}
      {part === "health" && health && <HealthPart days={health} start={rangeStart(range, new Date())} />}
    </section>
  );

  function strength(view: View) {
    return (
      <>
      {view.cards.length === 0 ? (
        <p className="text-muted">{t("progress.noLifts")}</p>
      ) : (
        view.cards.map((card) => <LiftCard key={card.exercise.id} card={card} />)
      )}

      <Card tone="panel-invert scroll-in" title={t("progress.total.title")}>
        <dl className="grid grid-cols-[1fr_auto] gap-x-3 items-baseline gap-y-1 text-sm">
          <Row label={t("progress.total.real")}>
            {view.real ? t("progress.kg", { value: formatNumber(view.real.total_kg, language) }) : "—"}
          </Row>
          <Row label={t("progress.total.estimated")}>
            {view.estimated ? t("progress.kg", { value: formatNumber(Math.round(view.estimated.total_kg * 10) / 10, language) }) : "—"}
          </Row>
        </dl>
        {view.real && <p className="text-xs text-muted">{t("progress.total.realOn", { date: showDate(view.real.date, language) })}</p>}
        {view.liftGroups === null && <p className="text-xs text-muted">{t("progress.total.noFederation")}</p>}
        {view.estimated && view.estimated.missing.length > 0 && (
          <p className="text-xs text-muted">{t("progress.total.missing", { names: view.estimated.missing.map(nameOf).join(", ") })}</p>
        )}
      </Card>
      </>
    );
  }

  function volume(view: View) {
    return (
      <Card title={t("progress.hardSets.title")}>
        {view.hard.tags.length === 0 ? (
          <p className="text-sm text-muted">{t("progress.hardSets.none")}</p>
        ) : (
          <ul className="flex flex-col gap-2">
            {view.hard.tags.map((tag) => {
              const name = tag === "" ? t("progress.hardSets.untagged") : t(`tags.${tag}`, { defaultValue: tag });
              const values = view.hard.weeks.map((w) => w.byTag[tag] ?? 0);
              return (
                <li key={tag} className="flex flex-col gap-0.5">
                  <span className="text-sm">{name}</span>
                  <Bars label={t("progress.hardSets.of", { name, count: values.reduce((a, b) => a + b, 0) })} values={values} />
                </li>
              );
            })}
          </ul>
        )}
        <p className="text-xs text-muted">{t("progress.hardSets.rule")}</p>
      </Card>
    );
  }

  function bodyweight(view: View) {
    return (
      <Card title={t("progress.bodyweight.title")}>
        {view.bodyweight.length === 0 ? (
          <p className="text-sm text-muted">{t("progress.bodyweight.none")}</p>
        ) : (
          <LineChart
            label={t("progress.bodyweight.chart", {
              count: view.bodyweight.length,
              last: formatNumber(view.bodyweight.at(-1)!.kg, language),
            })}
            points={view.bodyweight.map((p) => ({ x: dayOf(p.date), y: p.kg, marked: false }))}
            format={(n) => t("progress.kg", { value: formatNumber(n, language) })}
          />
        )}
      </Card>
    );
  }
}

function LiftCard({ card }: { card: ExerciseCard }) {
  const { t, i18n } = useTranslation();
  const language = i18n.language;
  const kind = card.exercise.load_kind;
  const { trainingPr, competitionPr, e1rm } = card;
  return (
    <Card
      title={
        <Link to={`/exercises/${encodeURIComponent(card.exercise.id)}`} className="underline-offset-2 hover:underline">
          {card.exercise.name}
        </Link>
      }
    >
      <dl className="grid grid-cols-[1fr_auto] gap-x-3 items-baseline gap-y-1 text-sm">
        <Row label={t("progress.card.trainingPr")}>
          {trainingPr ? (
            <>
              {t("progress.repMax", { load: showLoad(kind, trainingPr.load_kg, t, language), reps: trainingPr.reps })}
              {card.relative !== null && <span className="ml-1.5 text-base font-medium text-muted">{showRelative(card.relative, t, language)}</span>}
            </>
          ) : (
            "—"
          )}
        </Row>
        <Row label={t("progress.card.competitionPr")}>{competitionPr ? showLoad(kind, competitionPr.load_kg, t, language) : "—"}</Row>
        <Row label={t("progress.card.e1rm")}>{e1rm ? showLoad(kind, e1rm.load_kg, t, language) : "—"}</Row>
        <Row label={t("progress.card.referenceMax")}>
          {card.referenceMaxKg !== null ? showLoad(kind, card.referenceMaxKg, t, language) : "—"}
        </Row>
      </dl>
      <Sparkline card={card} />
    </Card>
  );
}

function Sparkline({ card }: { card: ExerciseCard }) {
  const { t } = useTranslation();
  if (card.sparkline.length === 0) return <p className="text-xs text-muted">{t("progress.card.noRecent")}</p>;
  return (
    <LineChart
      compact
      label={t("progress.card.sparkline", { name: card.exercise.name })}
      points={card.sparkline.map((p) => ({ x: dayOf(p.date), y: p.total_kg, marked: p.pr }))}
    />
  );
}
