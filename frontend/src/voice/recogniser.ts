/**
 * The browser's own speech recognition, one sentence at a time. On Android it hands the sound to
 * Google; nothing starts before the Athlete agreed to that (`VOICE_KEY`). Never throws.
 */

/** Dexie `meta`: true once dictation was agreed to on this phone. */
export const VOICE_KEY = "voice:on";
/** Some phones never say they stopped: give up on them. */
export const GIVE_UP_MS = 12_000;

export type VoiceError = "silence" | "denied" | "network" | "failed";

type Result = { length: number; [i: number]: { transcript: string } };
type RecognitionEvent = { results: { length: number; [i: number]: Result } };
export type Recognition = {
  lang: string;
  continuous: boolean;
  interimResults: boolean;
  maxAlternatives: number;
  onresult: ((event: RecognitionEvent) => void) | null;
  onerror: ((event: { error: string }) => void) | null;
  onend: (() => void) | null;
  start: () => void;
  stop: () => void;
  abort: () => void;
};
type VoiceWindow = { SpeechRecognition?: new () => Recognition; webkitSpeechRecognition?: new () => Recognition };

const constructorOf = (win: VoiceWindow) => win.SpeechRecognition ?? win.webkitSpeechRecognition;

export const voiceSupported = (win: VoiceWindow = window as unknown as VoiceWindow): boolean => constructorOf(win) !== undefined;

const ERRORS: Record<string, VoiceError> = {
  "no-speech": "silence",
  aborted: "silence",
  "not-allowed": "denied",
  "service-not-allowed": "denied",
  "audio-capture": "denied",
  network: "network",
};

export type Listener = {
  /** What it hears so far. */
  onHearing: (text: string) => void;
  /** The end: every reading of the sentence, best first, or why there is none. Called once. */
  onEnd: (outcome: { readings: string[] } | { error: VoiceError }) => void;
};
/** `stop` ends the sentence now and reads it; `cancel` forgets it, and nothing more is called. */
export type Listening = { stop: () => void; cancel: () => void };

export function listen(language: string, on: Listener, win: VoiceWindow = window as unknown as VoiceWindow): Listening {
  const Ctor = constructorOf(win);
  let over = false;
  let readings: string[] = [];
  let error: VoiceError | null = null;
  let recognition: Recognition | null = null;
  const finish = () => {
    if (over) return;
    over = true;
    clearTimeout(timer);
    on.onEnd(readings.length > 0 ? { readings } : { error: error ?? "silence" });
  };
  const timer = setTimeout(() => {
    finish();
    attempt(() => recognition?.abort());
  }, GIVE_UP_MS);
  try {
    if (!Ctor) throw new Error("no speech recognition");
    recognition = new Ctor();
    recognition.lang = language === "en" ? "en-GB" : "fr-FR";
    recognition.continuous = false;
    recognition.interimResults = true;
    recognition.maxAlternatives = 5;
    recognition.onresult = ({ results }) => {
      if (over) return;
      // One sentence may come in pieces; only the last has other readings worth trying.
      const pieces = Array.from({ length: results.length }, (_, i) => results[i]!);
      const last = pieces.pop();
      if (!last) return;
      const before = pieces.map((p) => p[0]!.transcript).join(" ");
      readings = Array.from({ length: last.length }, (_, i) => `${before} ${last[i]!.transcript}`.trim()).filter(Boolean);
      on.onHearing(readings[0] ?? "");
    };
    recognition.onerror = (event) => {
      error = ERRORS[event.error] ?? "failed";
    };
    recognition.onend = finish;
    recognition.start();
  } catch {
    error = "failed";
    // After returning, so the caller always has its handle first.
    queueMicrotask(finish);
  }
  return {
    stop: () => attempt(() => recognition?.stop()),
    cancel: () => {
      over = true;
      clearTimeout(timer);
      attempt(() => recognition?.abort());
    },
  };
}

function attempt(action: () => void) {
  try {
    action();
  } catch {
    // Already stopped.
  }
}
