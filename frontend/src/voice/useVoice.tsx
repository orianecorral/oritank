import { type ReactNode, useEffect, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import { Sheet } from "../calendar/Sheet";
import type { LoadKind } from "../catalog/types";
import { localDb } from "../db/local";
import { useDeviceValue } from "../gym/useDeviceValue";
import { vibrate } from "../workouts/device";
import { formatNumber } from "../workouts/format";
import type { SetPatch } from "../workouts/repo";
import type { WorkoutSet } from "../workouts/types";
import { bestReading, type Heard } from "./parse";
import { type Listening, listen, VOICE_KEY, type VoiceError, voiceSupported } from "./recogniser";

type Options = {
  /** The set spoken about; undefined when there is none to write. */
  set: WorkoutSet | undefined;
  kind: LoadKind;
  /** Between two sets: a lone number is the reps done. */
  resting: boolean;
  /** The load on screen, written or only proposed: "plus 5 kilos" starts from it. */
  shownLoad: number | null;
  write: (setId: string, changes: SetPatch) => Promise<unknown>;
  onDone: () => void;
  onGo: () => void;
};

type Said =
  | { state: "listening"; text: string }
  | { state: "understood"; what: string; setId: string; before: SetPatch }
  | { state: "unknown"; text: string }
  | { state: "error"; error: VoiceError };

/** The changes a sentence makes to a set. */
export function changesOf(heard: Heard, shownLoad: number | null): SetPatch {
  const changes: SetPatch = {};
  if (heard.load !== undefined) changes.load_kg = heard.load;
  else if (heard.loadBy !== undefined) changes.load_kg = Math.max(0, Math.round(((shownLoad ?? 0) + heard.loadBy) * 100) / 100);
  if (heard.reps !== undefined) changes.reps = heard.reps;
  if (heard.seconds !== undefined) changes.duration_s = heard.seconds;
  if (heard.rpe !== undefined) changes.rpe = heard.rpe;
  return changes;
}

/**
 * Dictation in Gym Mode: a microphone button, a panel that shows what was heard, and the question
 * asked once before any sound leaves the phone. What it understands is written at once, in full
 * view, and one tap takes it back.
 */
export function useVoice(options: Options) {
  const { t, i18n } = useTranslation();
  const lang = i18n.language === "en" ? "en" : "fr";
  const allowed = useDeviceValue(VOICE_KEY, false);
  const [asking, setAsking] = useState(false);
  const [said, setSaid] = useState<Said | null>(null);
  const [heard, setHeard] = useState(0);
  const listening = useRef<Listening | null>(null);
  /** The latest render's: a sentence ends long after the tap that began it. */
  const latest = useRef(options);
  useEffect(() => {
    latest.current = options;
  });
  const { set } = options;

  // Another set on screen: a sentence begun for the one before must not land on it.
  const setId = set?.id;
  useEffect(
    () => () => {
      listening.current?.cancel();
      listening.current = null;
      setSaid(null);
    },
    [setId],
  );

  function start() {
    if (!setId) return;
    setSaid({ state: "listening", text: "" });
    listening.current = listen(lang, {
      onHearing: (text) => setSaid({ state: "listening", text }),
      onEnd: (outcome) => {
        listening.current = null;
        if ("error" in outcome) setSaid({ state: "error", error: outcome.error });
        else void understand(outcome.readings);
      },
    });
  }

  async function understand(readings: string[]) {
    const { kind, resting, shownLoad, write, onDone, onGo } = latest.current;
    // Read again: a number typed just before the tap may not be on this render yet.
    const set = await localDb.workoutSets.get(latest.current.set?.id ?? "");
    const { text, heard: result } = bestReading(readings, lang, kind, resting);
    const changes = changesOf(result, set?.load_kg ?? shownLoad);
    const done = result.done === true && !resting && set?.done_at === null;
    const go = result.go === true && resting;
    const parts = [
      changes.load_kg != null && t("gym.kg", { kg: formatNumber(changes.load_kg, lang) }),
      changes.reps != null && t("voice.part.reps", { count: changes.reps }),
      changes.duration_s != null && t("voice.part.seconds", { count: changes.duration_s }),
      changes.rpe != null && t("gym.rest.rpeOf", { rpe: formatNumber(changes.rpe, lang) }),
      done && t("voice.part.done"),
    ].filter(Boolean);
    if (!set || (parts.length === 0 && !go)) {
      setSaid({ state: "unknown", text });
      return;
    }
    vibrate(40);
    const written = Object.keys(changes) as (keyof typeof changes)[];
    if (written.length > 0) {
      const before = Object.fromEntries(written.map((key) => [key, set[key as keyof WorkoutSet]])) as SetPatch;
      await write(set.id, changes);
      setHeard((n) => n + 1);
      setSaid({ state: "understood", what: parts.join(" · "), setId: set.id, before });
    } else setSaid(null);
    if (done) onDone();
    if (go) onGo();
  }

  async function takeBack(from: Extract<Said, { state: "understood" }>) {
    await latest.current.write(from.setId, from.before);
    setHeard((n) => n + 1);
    setSaid(null);
  }

  function tap() {
    if (listening.current) listening.current.stop();
    else if (allowed.value) start();
    else setAsking(true);
  }

  const supported = voiceSupported();
  const on = said?.state === "listening";
  const button: ReactNode = supported && set && (options.resting || set.done_at === null) && (
    <button
      type="button"
      aria-label={t(on ? "voice.stop" : "voice.say")}
      aria-pressed={on}
      disabled={!allowed.ready}
      className={`grid min-h-16 w-14 shrink-0 place-items-center border border-text/35 active:bg-text/15 ${!on ? "" : options.resting ? "voice-on bg-white text-black" : "voice-on bg-hot-fill text-accent-text"}`}
      onClick={tap}
    >
      <svg viewBox="0 0 24 24" className="h-7 w-7" fill="none" stroke="currentColor" strokeWidth={2} strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
        <path d="M12 3a3 3 0 013 3v5a3 3 0 01-6 0V6a3 3 0 013-3zM6 11a6 6 0 0012 0M12 17v4" />
      </svg>
    </button>
  );

  const hint = options.resting ? "voice.hintRest" : options.kind === "timed" ? "voice.hintTimed" : "voice.hint";
  const panel: ReactNode = said && (
    <div role="status" className="unfold flex items-center justify-between gap-3 border-l-4 border-current py-1 pl-3">
      {said.state === "listening" && (
        <p className="min-w-0">
          <span className="block font-semibold">{said.text || t("voice.listening")}</span>
          <span className="block text-sm opacity-80">{t(hint)}</span>
        </p>
      )}
      {said.state === "understood" && <p className="min-w-0 font-semibold">{t("voice.understood", { what: said.what })}</p>}
      {said.state === "unknown" && (
        <p className="min-w-0">
          <span className="block font-semibold">{t("voice.unknown", { text: said.text })}</span>
          <span className="block text-sm opacity-80">{t(hint)}</span>
        </p>
      )}
      {said.state === "error" && <p className="min-w-0 text-sm">{t(`voice.errors.${said.error}`)}</p>}
      {said.state === "understood" ? (
        <button type="button" className="min-h-12 shrink-0 border border-current/40 px-3 text-sm font-semibold" onClick={() => void takeBack(said)}>
          {t("voice.undo")}
        </button>
      ) : (
        !on && (
          <button type="button" className="min-h-12 shrink-0 px-3 text-sm font-semibold" onClick={() => setSaid(null)}>
            {t("voice.dismiss")}
          </button>
        )
      )}
    </div>
  );

  const consent: ReactNode = asking && (
    <Sheet title={t("voice.consentTitle")} subtitle={t("voice.consent")} onClose={() => setAsking(false)}>
      <p className="text-sm text-muted">{t("voice.consentOff")}</p>
      <button
        type="button"
        className="btn-primary min-h-14"
        onClick={() => {
          allowed.set(true);
          setAsking(false);
          start();
        }}
      >
        {t("voice.accept")}
      </button>
      <button type="button" className="btn-secondary" onClick={() => setAsking(false)}>
        {t("voice.refuse")}
      </button>
    </Sheet>
  );

  return { supported, heard, button, panel, consent };
}
