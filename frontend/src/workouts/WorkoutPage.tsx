import { useState } from "react";
import { useTranslation } from "react-i18next";
import { Link, useLocation, useNavigate, useParams } from "react-router";
import type { CatalogExercise } from "../catalog/types";
import { CompetitionLifts } from "../competitions/CompetitionLifts";
import { isCompetition } from "../competitions/logic";
import { federationName } from "../competitions/rulesets";
import { WorkoutCycleDay } from "../cycle/CycleRow";
import { localDb } from "../db/local";
import { describePrescription, formatTarget } from "../programs/format";
import { RepsCard } from "../reps/RepsCard";
import { HeartCard } from "../health/HeartCard";
import { WorkoutSummary } from "../progress/WorkoutSummary";
import { useTargets } from "../programs/hooks";
import { repsText } from "../programs/logic";
import { ShareWithCoach, coachText } from "../notes/CoachSummary";
import { WorkoutNote } from "../notes/WorkoutNote";
import { type BlockActions, type BlockTarget, BlockNode } from "./BlockNode";
import { ConfirmButton } from "./ConfirmButton";
import { EmomNode } from "./EmomNode";
import { ExercisePicker } from "./ExercisePicker";
import { DateSheet } from "./DateSheet";
import { durationText, isBackfilled, startedText } from "./elapsed";
import { formatNumber } from "./format";
import { GroupBuilder } from "./GroupBuilder";
import { type EmomMinute, type MinuteState, isItemDone, nextOpenItem, timelineItems } from "./groups";
import { useExerciseLookup, useLatestWeighIn, useLogWrite, useWorkout } from "./hooks";
import { DEFAULT_PLATES, type PlateSet, usesBar } from "../gym/plates";
import { PLATES_KEY } from "../gym/rest";
import { useDeviceValue } from "../gym/useDeviceValue";
import { isWarmup, localDate, setRows } from "./logic";
import { offerWarmups } from "./warmup";
import { WarmupSheet } from "./WarmupSheet";
import { type SetOption, VideoSheet } from "../videos/VideoSheet";
import { useWakeLock } from "./useWakeLock";
import { WorkoutClockBar } from "./WorkoutClock";
import * as repo from "./repo";
import { SupersetNode } from "./SupersetNode";
import type { WorkoutBlock, WorkoutSet } from "./types";

/**
 * One Workout as a vertical timeline of blocks (layout D): Exercises, Supersets and EMOMs. The
 * open block is a logbook table (or the EMOM clock); the others are chips. Finishing a block
 * opens the next one. A Competition (#39) shows its lifts' Attempts instead.
 */
export function WorkoutPage() {
  const { workoutId = "" } = useParams();
  const { t, i18n } = useTranslation();
  const navigate = useNavigate();
  const view = useWorkout(workoutId);
  /** The History tab when it was opened from there. */
  const back = (useLocation().state as { back?: string } | null)?.back ?? "/workout";
  const past = view.data && isBackfilled(view.data.workout) ? localDate(new Date(view.data.workout.started_at)) : undefined;
  const weighIn = useLatestWeighIn(past);
  const exercises = useExerciseLookup();
  const write = useLogWrite();
  /** undefined: follow the first block not done; null: everything closed. */
  const [chosenOpen, setChosenOpen] = useState<string | null | undefined>(undefined);
  /** The set whose Lift Videos are open (#40). */
  const [videoSet, setVideoSet] = useState<string | null>(null);
  const [dating, setDating] = useState(false);
  /** The block whose warm-ups are being chosen. */
  const [warming, setWarming] = useState<string | null>(null);
  const plates = useDeviceValue<PlateSet>(PLATES_KEY, DEFAULT_PLATES);
  const bodyweight = weighIn.data?.bodyweight_kg ?? null;
  const targetOf = useTargets(view.data?.maxes, bodyweight);
  useWakeLock(view.data?.running ?? false);

  if (view.isPending) return <p className="pt-4 text-muted">{t("common.loading")}</p>;
  if (!view.data) {
    return (
      <section className="flex flex-col gap-3 pt-4">
        <p>{t("workout.notFound")}</p>
        <Link to="/workout" className="text-accent underline">
          {t("workout.back")}
        </Link>
      </section>
    );
  }

  const { workout, blocks, lastTime, clips, memory, prescriptions } = view.data;
  const items = timelineItems(blocks);
  const openId = chosenOpen === undefined ? nextOpenItem(items) : chosenOpen;
  const now = () => new Date();
  const loadKind = (exerciseId: string) => exercises.get(exerciseId)?.load_kind ?? "external";

  /**
   * After a write that marks sets done: when it finishes the item, open the next one. Reads the
   * log again, because quick taps get ahead of what this render shows.
   */
  async function advance(itemId: string) {
    const after = timelineItems((await repo.loadWorkout(localDb, workout.id))?.blocks ?? []);
    const item = after.find((i) => i.id === itemId);
    if (item && isItemDone(item)) setChosenOpen(nextOpenItem(after));
  }

  /** Target vs actual: what the block's Prescription asks for, in the block's load semantics. */
  function blockTarget(prescriptionId: string | null, exercise: CatalogExercise | undefined): BlockTarget | null {
    const rx = prescriptionId ? view.data?.prescriptions.get(prescriptionId) : undefined;
    if (!rx) return null;
    const kind = exercise?.load_kind ?? "external";
    const load = targetOf(rx);
    return {
      line: describePrescription(rx, kind, load, t, i18n.language),
      load: load ? formatTarget(kind, load, t, i18n.language) : null,
      reps: repsText(rx),
    };
  }

  const coachOf = (block: WorkoutBlock) => prescriptions.get(block.prescription_id ?? "")?.note ?? null;

  async function tick(itemId: string, set: WorkoutSet) {
    await write(() => repo.tickSet(localDb, set.id, loadKind(set.exercise_id), now()));
    if (set.done_at !== null) return; // unticking never moves the open block
    await advance(itemId);
  }

  async function setMinute(itemId: string, minute: EmomMinute, state: MinuteState) {
    const ids = minute.sets.map((s) => s.id);
    await write(() => repo.setMinuteState(localDb, ids, state, loadKind(minute.block.exercise_id), now()));
    await advance(itemId);
  }

  async function addGroup(kind: "superset" | "emom", exerciseIds: string[], minutes: number | undefined) {
    const group = await write(() => repo.addGroup(localDb, workout.id, kind, exerciseIds, now(), { minutes }));
    setChosenOpen(group);
  }

  function actionsFor(itemId: string, block: WorkoutBlock, open: boolean): BlockActions {
    return {
      toggleOpen: () => setChosenOpen(open ? null : itemId),
      update: (set, changes) => void write(() => repo.updateSet(localDb, set.id, changes, now())),
      setType: (set, type) => void write(() => repo.setSetType(localDb, set.id, type, now())),
      addDropStep: (set) => void write(() => repo.addDropStep(localDb, set.id, now())),
      tick: (set) => void tick(itemId, set),
      addWarmups: () => setWarming(block.id),
      addSet: () => void write(() => repo.addSet(localDb, block.id, now())),
      deleteSet: (set) => void write(() => repo.deleteSet(localDb, set.id, now())),
      setPerSide: (perSide) => void write(() => repo.setPerSide(localDb, block.id, perSide, now())),
      deleteBlock: () => void write(() => repo.deleteBlock(localDb, block.id, now())),
      openVideos: (set) => setVideoSet(set.id),
    };
  }

  async function add(exercise: CatalogExercise) {
    const block = await write(() => repo.addBlock(localDb, workout.id, exercise.id, now()));
    setChosenOpen(block.id);
  }

  /** Finishing stays here, where the summary appears (#36, D4); saving a finished one goes back. */
  async function finish() {
    if (workout.finished_at !== null) return navigate(back);
    await write(() => repo.finishWorkout(localDb, workout.id, now()));
    window.scrollTo?.({ top: 0 });
  }

  async function remove() {
    await write(() => repo.deleteWorkout(localDb, workout.id, now()));
    navigate(back, { replace: true });
  }

  /** Every live set of the Workout, labelled, for the video sheet's set pickers. */
  const setOptions: SetOption[] = blocks.flatMap(({ block, sets }) => {
    const name = exercises.get(block.exercise_id)?.name ?? t("workout.unknownExercise");
    return setRows(sets)
      .filter(({ set }) => set.drop_step === 0)
      .map(({ set, number }) => ({
      set,
      label:
        set.set_type === "attempt"
          ? t("competition.attemptOption", { name, n: t(`competition.attempt_${set.position}`) })
          : t("videos.setOption", { name, n: `${isWarmup(set) ? t("workout.setTypeShort.warmup") : ""}${number}`, side: set.side ? ` ${t(`workout.side.${set.side}`)}` : "" }),
    }));
  });

  function warmupSheet({ block, sets }: repo.LoadedBlock) {
    const exercise = exercises.get(block.exercise_id);
    const kind = exercise?.load_kind ?? "external";
    const step = exercise?.load_step || 2.5;
    const last = lastTime.get(block.exercise_id) ?? [];
    const rx = prescriptions.get(block.prescription_id ?? "");
    const load =
      sets.find((s) => !isWarmup(s))?.load_kg ?? (rx && targetOf(rx)?.min) ?? last.find((s) => !isWarmup(s))?.load_kg ?? null;
    const bar = usesBar(exercise, exercises.get(exercise?.parent_id ?? "")) ? plates.value.bar : null;
    return (
      <WarmupSheet
        name={exercise?.name ?? t("workout.unknownExercise")}
        kind={kind}
        step={step}
        load={load}
        offer={offerWarmups({ kind, load, step, bar, last })}
        onAdd={(rows) => {
          setWarming(null);
          void write(() => repo.addWarmups(localDb, block.id, rows, now()));
        }}
        onClose={() => setWarming(null)}
      />
    );
  }
  const toWarmUp = blocks.find((b) => b.block.id === warming);

  const started = startedText(workout, i18n.language);
  const competition = isCompetition(workout);
  const duration = durationText(workout, t);
  const meetDate = workout.competition_date
    ? new Intl.DateTimeFormat(i18n.language, { dateStyle: "long", timeZone: "UTC" }).format(new Date(`${workout.competition_date}T00:00:00Z`))
    : "";

  return (
    <section className="flex flex-col gap-4 pt-2">
      <div>
        <Link to={back} className="text-sm text-muted">
          {t("workout.back")}
        </Link>
        <h1 className="title first-letter:uppercase">{competition ? workout.competition_name : started}</h1>
        <p className="text-sm text-muted">
          {t(workout.finished_at ? "workout.finished" : past ? "past.toFill" : "workout.inProgress")}
          {competition
            ? ` · ${t("competition.summary", {
                federation: federationName(workout.ruleset as string),
                date: meetDate,
                kg: formatNumber(workout.weigh_in_kg ?? 0, i18n.language),
              })}`
            : bodyweight !== null && ` · ${t("workout.bodyweightNow", { kg: formatNumber(bodyweight, i18n.language) })}`}
          {duration && ` · ${duration}`}
        </p>
        {!competition && (
          <button type="button" className="min-h-11 text-sm text-accent underline" onClick={() => setDating(true)}>
            {t("past.change")}
          </button>
        )}
        {dating && (
          <DateSheet
            title={t("past.change")}
            hint={t("past.changeHint")}
            initial={localDate(new Date(workout.started_at))}
            action={(date) => t("past.moveTo", { date })}
            onPick={(day) => {
              setDating(false);
              void write(() => repo.moveWorkout(localDb, workout.id, day, now()));
            }}
            onClose={() => setDating(false)}
          />
        )}
      </div>

      {view.data.running && (
        <WorkoutClockBar
          since={workout.started_at}
          sets={blocks.flatMap((b) => b.sets)}
          onFinish={() => void finish()}
        />
      )}
      {view.data.running && blocks.length > 0 && (
        <Link to={`/workout/${workout.id}/gym`} state={{ fromWorkout: true }} className="btn-primary min-h-14 text-lg">
          {t("gym.open")}
        </Link>
      )}

      {workout.finished_at !== null && <WorkoutSummary workout={workout} />}
      {!view.data.running && <RepsCard workoutId={workout.id} blocks={blocks} title={t("reps.card.title")} full />}
      {workout.finished_at !== null && <HeartCard workout={workout} />}
      {workout.finished_at !== null && <WorkoutCycleDay day={localDate(new Date(workout.started_at))} />}

      {competition ? (
        <CompetitionLifts
          workout={workout}
          blocks={blocks}
          exercises={exercises}
          clips={clips}
          write={write}
          openVideos={(set) => setVideoSet(set.id)}
        />
      ) : blocks.length === 0 ? (
        <p className="text-muted">{t("workout.noExercises")}</p>
      ) : (
        <ol aria-label={t("workout.timeline")} className="relative before:absolute before:top-2 before:bottom-2 before:left-[6px] before:w-0.5 before:bg-border">
          {items.map((item) => {
            const open = openId === item.id;
            const toggleOpen = () => setChosenOpen(open ? null : item.id);
            const deleteGroup = () => void write(() => repo.deleteGroup(localDb, item.id, now()));
            if (item.kind === "superset") {
              return (
                <SupersetNode
                  key={item.id}
                  item={item}
                  open={open}
                  exercises={exercises}
                  lastTime={lastTime}
                  bodyweightKg={bodyweight}
                  actionsFor={(block) => actionsFor(item.id, block, open)}
                  targetFor={(block) => blockTarget(block.prescription_id, exercises.get(block.exercise_id))}
                  toggleOpen={toggleOpen}
                  addRound={() => void write(() => repo.addRound(localDb, item.id, now()))}
                  deleteGroup={deleteGroup}
                  clips={clips}
                  coachFor={coachOf}
                  memory={memory}
                />
              );
            }
            if (item.kind === "emom") {
              return (
                <EmomNode
                  key={item.id}
                  item={item}
                  open={open}
                  exercises={exercises}
                  toggleOpen={toggleOpen}
                  setMinute={(minute, state) => void setMinute(item.id, minute, state)}
                  updateMinute={(minute, changes) =>
                    void write(async () => {
                      for (const s of minute.sets) await repo.updateSet(localDb, s.id, changes, now());
                    })
                  }
                  deleteGroup={deleteGroup}
                  coachFor={coachOf}
                  memory={memory}
                />
              );
            }
            const loaded = item.blocks[0]!;
            const { block } = loaded;
            const exercise = exercises.get(block.exercise_id);
            return (
              <BlockNode
                key={item.id}
                loaded={loaded}
                exercise={exercise}
                open={open}
                lastTime={lastTime.get(block.exercise_id) ?? []}
                bodyweightKg={bodyweight}
                target={blockTarget(block.prescription_id, exercise)}
                clips={clips}
                coach={coachOf(block)}
                memory={memory.get(block.exercise_id)}
                actions={actionsFor(item.id, block, open)}
              />
            );
          })}
        </ol>
      )}

      {toWarmUp && warmupSheet(toWarmUp)}
      {videoSet !== null && setOptions.some((o) => o.set.id === videoSet) && (
        <VideoSheet setId={videoSet} options={setOptions} clips={clips} onClose={() => setVideoSet(null)} />
      )}

      {!competition && (
        <>
          <ExercisePicker onPick={(exercise) => void add(exercise)} />
          <GroupBuilder onCreate={(kind, ids, minutes) => void addGroup(kind, ids, minutes)} />
        </>
      )}

      <WorkoutNote key={workout.id} workout={workout} />

      <div className="flex flex-col gap-2 pt-2">
        {workout.finished_at !== null && !competition && blocks.length > 0 && (
          <ShareWithCoach
            text={() =>
              coachText(
                {
                  workout,
                  blocks,
                  exercises,
                  askedOf: (block) => ({
                    target: blockTarget(block.prescription_id, exercises.get(block.exercise_id))?.line ?? null,
                    coach: coachOf(block),
                  }),
                },
                t,
                i18n.language,
              )
            }
          />
        )}
        <button type="button" className="btn-primary" onClick={() => void finish()}>
          {workout.finished_at ? t("workout.save") : t("workout.finish")}
        </button>
        <ConfirmButton
          className="min-h-12 rounded-lg border border-border px-4 font-semibold"
          label={t("workout.delete")}
          confirmLabel={t("workout.confirmDelete")}
          onConfirm={() => void remove()}
        />
      </div>
    </section>
  );
}
