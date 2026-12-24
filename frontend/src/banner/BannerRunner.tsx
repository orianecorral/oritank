import { useQueryClient } from "@tanstack/react-query";
import { useEffect, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import { localDb } from "../db/local";
import { REST_KEY, REST_LENGTHS_KEY, type Rest, type RestLengths } from "../gym/rest";
import { setChosenStep, useChosenStep } from "../gym/chosen";
import { useDeviceValue } from "../gym/useDeviceValue";
import { useTargets } from "../programs/hooks";
import { requestSync } from "../sync/sync";
import { LOG_KEY, useExerciseLookup, useLatestWeighIn, useRunningWorkout, useWorkout } from "../workouts/hooks";
import { applyEvents, lastApplied } from "./apply";
import { bannerPlan } from "./plan";
import { onBannerEvents, send } from "./shell";
import { useShellVersion } from "./useShellVersion";

/** Keeps the Android app's banner and the running Workout in step. Does nothing in a browser. */
export function BannerRunner() {
  return useShellVersion() === null ? null : <Runner />;
}

function Runner() {
  const running = useRunningWorkout();
  const queryClient = useQueryClient();
  const exercises = useExerciseLookup();
  const known = exercises.size > 0;
  /** The last tap written down; null until this phone was asked. */
  const [acked, setAcked] = useState<number | null>(null);

  useEffect(() => {
    void lastApplied(localDb).then((n) => setAcked((now) => now ?? n));
  }, []);

  useEffect(() => {
    if (!known) return; // a set's kind says whether the bodyweight counts
    let queue = Promise.resolve();
    return onBannerEvents((events) => {
      queue = queue
        .then(async () => {
          const before = await lastApplied(localDb);
          const applied = await applyEvents(localDb, events, (id) => exercises.get(id)?.load_kind ?? "external");
          if (applied !== before) {
            setChosenStep(null);
            requestSync();
            await queryClient.invalidateQueries({ queryKey: LOG_KEY });
          }
          setAcked(applied); // only now: the plan sent next has them
        })
        .catch(() => undefined); // the app keeps them and sends them again
    });
  }, [known, exercises, queryClient]);

  const workout = running.data;
  const none = workout === null || (workout !== undefined && workout.ruleset !== null);
  useEffect(() => {
    if (none && acked !== null) send({ type: "plan", plan: null, acked });
  }, [none, acked]);
  // Signed out.
  useEffect(() => () => send({ type: "plan", plan: null, acked: 0 }), []);

  return workout && !none && acked !== null && known ? <Plan workoutId={workout.id} acked={acked} /> : null;
}

function Plan({ workoutId, acked }: { workoutId: string; acked: number }) {
  const { t, i18n } = useTranslation();
  const view = useWorkout(workoutId).data;
  const exercises = useExerciseLookup();
  const targetOf = useTargets(view?.maxes, useLatestWeighIn().data?.bodyweight_kg ?? null);
  const rest = useDeviceValue<Rest | null>(REST_KEY, null);
  const lengths = useDeviceValue<RestLengths>(REST_LENGTHS_KEY, {});
  const chosen = useChosenStep();
  const ready = rest.ready && lengths.ready;
  const sent = useRef("");
  useEffect(() => {
    if (!view || !ready) return;
    const plan = bannerPlan(view, { exercises, targetOf, lengths: lengths.value, rest: rest.value, chosen, now: Date.now(), t, lang: i18n.language });
    const message = { type: "plan", plan, acked } as const;
    const text = JSON.stringify(message);
    if (text === sent.current) return; // each sync refreshes the view, mostly for nothing
    sent.current = text;
    send(message);
  }, [view, ready, exercises, targetOf, lengths.value, rest.value, chosen, acked, t, i18n.language]);
  return null;
}
