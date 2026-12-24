import { type TouchEvent, useEffect, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import { Link, Navigate, useLocation, useNavigate, useParams } from "react-router";
import { Sheet } from "../calendar/Sheet";
import { localDb } from "../db/local";
import { describePrescription } from "../programs/format";
import { useTargets } from "../programs/hooks";
import { type Beeper, createBeeper } from "../workouts/device";
import { EmomNode } from "../workouts/EmomNode";
import { describeSet } from "../workouts/format";
import { type TimelineItem, isItemDone, supersetLetter, timelineItems } from "../workouts/groups";
import { type WorkoutView, useExerciseLookup, useLatestWeighIn, useLogWrite, useWorkout } from "../workouts/hooks";
import { isWarmup, sameSetLastTime } from "../workouts/logic";
import * as repo from "../workouts/repo";
import { offerWarmups } from "../workouts/warmup";
import { WarmupSheet } from "../workouts/WarmupSheet";
import type { WorkoutSet } from "../workouts/types";
import { useWakeLock } from "../workouts/useWakeLock";
import { Elapsed } from "../workouts/WorkoutClock";
import { MusicButton, MusicStrip } from "../music/GymMusic";
import { useVoice } from "../voice/useVoice";
import { DEFAULT_PLATES, type PlateSet, usesBar } from "./plates";
import { PLATES_KEY, REST_KEY, REST_LENGTHS_KEY, type Rest, type RestLengths, changeRest, isCurrentRest, plannedRest, restKey, restSeconds } from "./rest";
import { RestScreen, TAP_GUARD_MS } from "./RestScreen";
import { SetScreen } from "./SetScreen";
import { type GymStep, type SetStep, currentStep, gymSteps, propose } from "./steps";
import { useDeviceValue } from "./useDeviceValue";

/**
 * Gym Mode: the running Workout one set at a time, for one thumb and tired eyes. It writes the
 * same sets as the logbook, on the phone first, so it needs no network and either screen can
 * take over from the other.
 */
export function GymPage() {
  const { workoutId = "" } = useParams();
  const { t } = useTranslation();
  const view = useWorkout(workoutId);
  if (view.isPending) return <p className="p-4 text-muted">{t("common.loading")}</p>;
  const workout = view.data?.workout;
  // Only a training Workout still open has a next set.
  if (!view.data || !workout || workout.finished_at !== null || workout.ruleset !== null) {
    return <Navigate to={`/workout/${workoutId}`} replace />;
  }
  return <Gym key={workoutId} view={view.data} />;
}

const SWIPE_PX = 70;

const justChanged = (at: number) => Date.now() - at < TAP_GUARD_MS;

function Gym({ view }: { view: WorkoutView }) {
  const { t, i18n } = useTranslation();
  const navigate = useNavigate();
  const location = useLocation();
  const exercises = useExerciseLookup();
  const write = useLogWrite();
  const bodyweight = useLatestWeighIn().data?.bodyweight_kg ?? null;
  const targetOf = useTargets(view.maxes, bodyweight);
  const rest = useDeviceValue<Rest | null>(REST_KEY, null);
  const lengths = useDeviceValue<RestLengths>(REST_LENGTHS_KEY, {});
  const plates = useDeviceValue<PlateSet>(PLATES_KEY, DEFAULT_PLATES);
  /** A step gone to by hand; null follows the Workout. */
  const [chosen, setChosen] = useState<string | null>(null);
  const [listing, setListing] = useState(false);
  /** Choosing the warm-ups of the Exercise on screen. */
  const [warming, setWarming] = useState(false);
  const [beeper] = useState<Beeper>(() => createBeeper());
  const [openedAt] = useState(() => Date.now());
  const busy = useRef(false);
  /** When the step on screen last changed under the finger. */
  const changedAt = useRef(0);
  const touch = useRef<{ x: number; y: number } | null>(null);
  useWakeLock(true);

  const { workout, blocks } = view;
  const lang = i18n.language;
  const items = timelineItems(blocks);
  const steps = gymSteps(items);
  const step = steps.find((s) => s.id === chosen) ?? currentStep(steps);
  const index = step ? steps.indexOf(step) : steps.length;
  const sets = new Map(blocks.flatMap((b) => b.sets).map((s) => [s.id, s]));
  const nameOf = (id: string) => exercises.get(id)?.name ?? t("workout.unknownExercise");
  const kindOf = (id: string) => exercises.get(id)?.load_kind ?? "external";

  const restSets = (rest.value?.setIds ?? []).map((id) => sets.get(id)).filter((s): s is WorkoutSet => s?.done_at != null);
  const resting = isCurrentRest(rest.value, workout.id, openedAt) && restSets.length > 0 && !listing;

  useEffect(() => {
    changedAt.current = Date.now();
  }, [step?.id, resting]);

  function close() {
    // Back to the page it was opened from, so "back" does not go through it twice.
    if ((location.state as { fromWorkout?: boolean } | null)?.fromWorkout) navigate(-1);
    else navigate(`/workout/${workout.id}`, { replace: true });
  }
  function go(id: string | null) {
    setChosen(id);
    document.getElementById("gym-scroll")?.scrollTo?.({ top: 0 });
  }
  const move = (by: number) => {
    const to = steps[Math.min(steps.length - 1, Math.max(0, index + by))];
    if (to && to !== step) go(to.id);
  };

  const rxOf = (s: SetStep) => view.prescriptions.get(s.block.prescription_id ?? "");
  const lastOf = (s: SetStep) => sameSetLastTime(view.lastTime.get(s.block.exercise_id) ?? [], s);
  function proposalOf(s: SetStep) {
    const rx = rxOf(s);
    const today = blocks.find((b) => b.block.id === s.block.id)?.sets ?? [];
    return propose(s, kindOf(s.block.exercise_id), { today, rx, target: (rx && targetOf(rx)?.min) ?? null, last: lastOf(s) });
  }

  const update = (set: WorkoutSet, changes: repo.SetPatch) => void write(() => repo.updateSet(localDb, set.id, changes, new Date()));

  /** Save what the screen shows, tick the set, then rest, unless the round goes on. */
  async function finishSet(s: SetStep) {
    if (busy.current || s.done || justChanged(changedAt.current)) return;
    busy.current = true;
    beeper.unlock(); // inside the tap, so the end of the rest may sound
    try {
      const shown = proposalOf(s);
      await write(async () => {
        // Read again: a number typed just before the tap may not be on this render yet.
        const now = await localDb.workoutSets.get(s.id);
        if (!now || now.done_at !== null) return;
        const blank: repo.SetPatch = {};
        if (now.load_kg === null && shown.load !== null) blank.load_kg = shown.load;
        if (now.reps === null && shown.reps !== null) blank.reps = shown.reps;
        if (now.duration_s === null && shown.seconds !== null) blank.duration_s = shown.seconds;
        if (Object.keys(blank).length > 0) await repo.updateSet(localDb, s.id, blank, new Date());
        await repo.tickSet(localDb, s.id, kindOf(s.block.exercise_id), new Date());
      });
      const after = gymSteps(timelineItems((await repo.loadWorkout(localDb, workout.id))?.blocks ?? []));
      const next = currentStep(after);
      if (next?.round !== s.round) {
        const round = after.filter((x): x is SetStep => x.kind === "set" && x.round === s.round && x.done);
        // A Superset's rest may be written on any of its Exercises.
        const asked = isWarmup(s.set) ? [] : [s, ...round].map((x) => plannedRest(rxOf(x)?.note)).filter((x) => x !== null);
        const planned = asked[0];
        const key = planned === undefined ? restKey(s.block.exercise_id, s.set.set_type) : s.block.id;
        const usual = planned ?? restSeconds(lengths.value, exercises.get(s.block.exercise_id), s.block.exercise_id, s.set.set_type);
        rest.set({
          workoutId: workout.id,
          setIds: round.flatMap((x) => [x.id, ...x.drops.map((d) => d.id)]),
          lastId: s.id,
          startedAt: Date.now(),
          seconds: next ? (lengths.value[key] ?? usual) : null,
          key,
          planned,
        });
      }
      go(null);
    } finally {
      busy.current = false;
    }
  }

  async function undo(id: string) {
    const set = await localDb.workoutSets.get(id);
    if (set && set.done_at !== null) await write(() => repo.tickSet(localDb, id, kindOf(set.exercise_id), new Date()));
    rest.set(null);
    go(id);
  }

  function resize(by: number) {
    const current = rest.value;
    const set = current && sets.get(current.lastId);
    if (!current || current.seconds === null || !set) return;
    const seconds = changeRest(current.seconds, by);
    rest.set({ ...current, seconds });
    lengths.set({ ...lengths.value, [current.key ?? restKey(set.exercise_id, set.set_type)]: seconds });
  }

  async function addWarmups(s: SetStep, rows: Parameters<typeof repo.addWarmups>[2]) {
    setWarming(false);
    const [first] = await write(() => repo.addWarmups(localDb, s.block.id, rows, new Date()));
    if (first) go(first.id);
  }

  async function removeSet(id: string) {
    await write(() => repo.deleteSet(localDb, id, new Date()));
    go(null);
  }

  async function finish() {
    await write(() => repo.finishWorkout(localDb, workout.id, new Date()));
    rest.set(null);
    close();
  }

  function swiped(e: TouchEvent) {
    const from = touch.current;
    const to = e.changedTouches[0];
    touch.current = null;
    if (!from || !to || resting || listing || warming) return;
    const [dx, dy] = [to.clientX - from.x, to.clientY - from.y];
    if (Math.abs(dx) > SWIPE_PX && Math.abs(dx) > 2 * Math.abs(dy)) move(dx < 0 ? 1 : -1);
  }

  /** The set a dictated sentence is about: the one on screen, or at rest the one just done. */
  const spokenStep = resting ? steps.find((s): s is SetStep => s.kind === "set" && s.id === rest.value?.lastId) : step?.kind === "set" ? step : undefined;
  const voice = useVoice({
    set: spokenStep?.set,
    kind: spokenStep ? kindOf(spokenStep.block.exercise_id) : "external",
    resting,
    shownLoad: spokenStep ? proposalOf(spokenStep).load : null,
    write: (id, changes) => write(() => repo.updateSet(localDb, id, changes, new Date())),
    onDone: () => {
      if (spokenStep && !resting) void finishSet(spokenStep);
    },
    onGo: () => {
      if (!resting) return;
      rest.set(null);
      go(null);
    },
  });

  const ofBlock = (s: SetStep) => steps.filter((x): x is SetStep => x.kind === "set" && x.block.id === s.block.id);
  /** Until its first working set is done; a hold has no load to build up to. */
  const canWarmUp = (s: SetStep) => kindOf(s.block.exercise_id) !== "timed" && !ofBlock(s).some((x) => x.done && !isWarmup(x.set));

  function warmupSheet(s: SetStep) {
    const exercise = exercises.get(s.block.exercise_id);
    const first = ofBlock(s).find((x) => !isWarmup(x.set));
    const load = first ? proposalOf(first).load : null;
    const kind = kindOf(s.block.exercise_id);
    const loadStep = exercise?.load_step || 2.5;
    return (
      <WarmupSheet
        name={nameOf(s.block.exercise_id)}
        kind={kind}
        step={loadStep}
        load={load}
        offer={offerWarmups({
          kind,
          load,
          step: loadStep,
          bar: usesBar(exercise, exercises.get(exercise?.parent_id ?? "")) ? plates.value.bar : null,
          last: view.lastTime.get(s.block.exercise_id) ?? [],
        })}
        onAdd={(rows) => void addWarmups(s, rows)}
        onClose={() => setWarming(false)}
      />
    );
  }

  const nextLine = (s: GymStep) => {
    if (s.kind === "emom") return { name: t("workout.group.emom", { minutes: s.item.minutes ?? 0 }), line: "" };
    const p = proposalOf(s);
    const as = { ...s.set, load_kg: p.load, reps: p.reps, duration_s: p.seconds, rpe: null };
    return { name: nameOf(s.block.exercise_id), line: describeSet(kindOf(s.block.exercise_id), as, t, lang) };
  };

  const bar = (
    <header className="flex items-center justify-between gap-2 border-b border-border px-2 pt-[env(safe-area-inset-top)]">
      <button type="button" className="min-h-12 px-3 text-sm font-semibold" onClick={close}>
        {t("gym.close")}
      </button>
      <Elapsed since={workout.started_at} className="text-2xl" />
      <MusicButton />
      <button type="button" className="min-h-12 px-3 text-sm font-semibold" onClick={() => setListing(true)}>
        {t("gym.list")}
      </button>
    </header>
  );

  let body;
  if (!rest.ready) body = null;
  else if (resting && rest.value) {
    const next = currentStep(steps);
    body = (
      <RestScreen
        key={rest.value.startedAt}
        rest={rest.value}
        sets={restSets}
        exercises={exercises}
        beeper={beeper}
        next={next && nextLine(next)}
        update={update}
        heard={voice.heard}
        voice={voice.supported ? voice : null}
        onChange={resize}
        onUndo={() => void undo(rest.value!.lastId)}
        onGo={() => {
          rest.set(null);
          go(null);
        }}
      />
    );
  } else if (step?.kind === "emom") {
    body = <Emom step={step} view={view} />;
  } else if (step) {
    const { block } = step;
    const exercise = exercises.get(block.exercise_id);
    const rx = rxOf(step);
    const target = rx ? targetOf(rx) : null;
    body = (
      <SetScreen
        key={step.id}
        step={step}
        exercise={exercise}
        parent={exercises.get(exercise?.parent_id ?? "")}
        proposal={proposalOf(step)}
        siblings={ofBlock(step)}
        target={rx ? describePrescription(rx, kindOf(block.exercise_id), target, t, lang) : null}
        noMax={rx !== undefined && rx.percent_min !== null && target === null}
        last={lastOf(step)}
        coach={rx?.note ?? null}
        memory={view.memory.get(block.exercise_id)}
        plates={plates.value}
        onPlates={plates.set}
        update={update}
        heard={voice.heard}
        onWarmup={canWarmUp(step) ? () => setWarming(true) : null}
        onRemove={isWarmup(step.set) && !step.done ? () => void removeSet(step.id) : null}
      />
    );
  } else {
    const done = steps.length;
    body = (
      <div className="flex flex-1 flex-col justify-center gap-4 px-4 text-center">
        <h1 className="title text-5xl">{t(done > 0 ? "gym.allDone" : "gym.empty")}</h1>
        <p className="text-muted">{t(done > 0 ? "gym.allDoneHint" : "gym.emptyHint")}</p>
        {done > 0 && (
          <button type="button" className="btn-primary min-h-16 text-xl" onClick={() => void finish()}>
            {t("workout.finish")}
          </button>
        )}
        <Link to={`/workout/${workout.id}`} replace className="btn-secondary">
          {t("gym.toLogbook")}
        </Link>
      </div>
    );
  }

  const arrow = "grid min-h-16 w-11 shrink-0 place-items-center border border-text/35 text-2xl active:bg-text/15 disabled:opacity-30";
  return (
    <div
      id="gym-scroll"
      className="gym fixed inset-0 z-20 mx-auto flex max-w-xl flex-col overflow-y-auto"
      onTouchStart={(e) => (touch.current = e.touches[0] ? { x: e.touches[0].clientX, y: e.touches[0].clientY } : null)}
      onTouchEnd={swiped}
    >
      {bar}
      <MusicStrip />
      {body}
      {!resting && rest.ready && step && (
        <footer className="sticky bottom-0 mt-auto flex flex-col gap-2 border-t border-border bg-bg px-4 pt-3 pb-[max(env(safe-area-inset-bottom),0.75rem)]">
          {step.kind === "set" && voice.panel}
          <div className="flex gap-2">
          <button type="button" aria-label={t("gym.previous")} className={arrow} disabled={index <= 0} onClick={() => move(-1)}>
            ‹
          </button>
          {step.kind === "emom" ? (
            <span className="flex-1" />
          ) : step.done ? (
            <button type="button" className="btn-secondary min-h-16 flex-1 text-lg" onClick={() => void undo(step.id)}>
              {t("gym.undoDone")}
            </button>
          ) : (
            <button type="button" className="btn-primary min-h-16 min-w-0 flex-1 px-2 text-xl" onClick={() => void finishSet(step)}>
              {t("gym.done")}
            </button>
          )}
          {step.kind === "set" && voice.button}
          <button type="button" aria-label={t("gym.next")} className={arrow} disabled={index >= steps.length - 1} onClick={() => move(1)}>
            ›
          </button>
          </div>
        </footer>
      )}
      {voice.consent}
      {warming && step?.kind === "set" && warmupSheet(step)}
      {listing && (
        <Sheet title={t("gym.listTitle")} subtitle={t("gym.listHint")} onClose={() => setListing(false)}>
          <ol className="flex flex-col">
            {items.map((item) => (
              <Entry
                key={item.id}
                item={item}
                steps={steps.filter((s) => s.item.id === item.id)}
                current={step?.item.id === item.id}
                nameOf={nameOf}
                onPick={(id) => {
                  rest.set(null);
                  setListing(false);
                  go(id);
                }}
              />
            ))}
          </ol>
        </Sheet>
      )}
    </div>
  );
}

/** One Exercise of the list: how far it is, and the way to it when its rack is free. */
function Entry({ item, steps, current, nameOf, onPick }: { item: TimelineItem; steps: GymStep[]; current: boolean; nameOf: (id: string) => string; onPick: (stepId: string) => void }) {
  const { t } = useTranslation();
  const name = item.blocks
    .map(({ block }, i) =>
      item.blocks.length > 1 ? t("workout.group.member", { letter: supersetLetter(i), name: nameOf(block.exercise_id) }) : nameOf(block.exercise_id),
    )
    .join(" / ");
  const to = steps.find((s) => !s.done) ?? steps[0];
  const done = isItemDone(item);
  if (!to) return null;
  return (
    <li className="border-t border-border first:border-t-0">
      <button type="button" aria-current={current || undefined} className="flex min-h-14 w-full items-center justify-between gap-3 text-left active:bg-text/10" onClick={() => onPick(to.id)}>
        <span className={`font-semibold first-letter:uppercase ${done ? "text-muted" : ""}`}>{name}</span>
        <span className={`figure shrink-0 text-xl ${current ? "text-accent" : ""}`}>
          {item.kind === "emom" ? t("workout.group.emom", { minutes: item.minutes ?? 0 }) : `${steps.filter((s) => s.done).length}/${steps.length}`}
        </span>
      </button>
    </li>
  );
}

/** An EMOM keeps the clock it has in the logbook. */
function Emom({ step, view }: { step: GymStep; view: WorkoutView }) {
  const exercises = useExerciseLookup();
  const write = useLogWrite();
  return (
    <ol className="px-4 pt-4">
      <EmomNode
        key={step.id}
        item={step.item}
        open
        exercises={exercises}
        memory={view.memory}
        coachFor={(block) => view.prescriptions.get(block.prescription_id ?? "")?.note ?? null}
        toggleOpen={() => undefined}
        setMinute={(minute, state) =>
          void write(() =>
            repo.setMinuteState(localDb, minute.sets.map((s) => s.id), state, exercises.get(minute.block.exercise_id)?.load_kind ?? "external", new Date()),
          )
        }
        updateMinute={(minute, changes) =>
          void write(async () => {
            for (const s of minute.sets) await repo.updateSet(localDb, s.id, changes, new Date());
          })
        }
        deleteGroup={() => void write(() => repo.deleteGroup(localDb, step.item.id, new Date()))}
      />
    </ol>
  );
}
