import type { LoadKind } from "../catalog/types";
import { MAX_LOAD_KG, RPE_OPTIONS } from "../workouts/logic";
import { digits, type VoiceLanguage } from "./numbers";

/** What a sentence says about one set. A field not said is absent. */
export type Heard = {
  load?: number;
  /** "Plus 5 kilos" on a bar: from the load on screen. */
  loadBy?: number;
  reps?: number;
  seconds?: number;
  rpe?: number;
  /** "Fait": tick the set as well. */
  done?: true;
  /** "Je repars": end the rest. */
  go?: true;
};

const N = String.raw`(\d+(?:\.\d+)?)`;
const KG = String.raw`(?:kg|kgs|kilos?|kilogrammes?|kilograms?)\b`;
/** The words for reps, and what the recogniser often writes instead. */
const REPS = String.raw`(?:reps?|raps?|repetitions?|repete|repets?|wraps?)\b`;
const RPE = String.raw`(?:r ?p ?(?:e|i|he|heu|a)?|erpe|air ?pe?|are ?p ?e|effort|@)`;
const TIMES = String.raw`(?:x|×|\*|fois|times|for|pour|by)`;

/** Number words the recogniser mistakes for another word, only right before what they count. */
const SOUNDS: Record<VoiceLanguage, [RegExp, string][]> = {
  fr: [
    [new RegExp(String.raw`\b(?:cette|cet|set|sete) (?=${REPS})`, "g"), "7 "],
    [new RegExp(String.raw`\b(?:sans|sang) (?=${KG})`, "g"), "100 "],
    [new RegExp(String.raw`\b(?:vin|vins|vain) (?=${KG}|${REPS})`, "g"), "20 "],
    [new RegExp(String.raw`\b(?:sis|si) (?=${REPS})`, "g"), "6 "],
    [new RegExp(String.raw`\b(?:saint|sain|sein) (?=${KG}|${REPS})`, "g"), "5 "],
  ],
  en: [
    [new RegExp(String.raw`\b(?:to|too) (?=${REPS})`, "g"), "2 "],
    [new RegExp(String.raw`\bfor (?=${REPS})`, "g"), "4 "],
    [new RegExp(String.raw`\bate (?=${REPS})`, "g"), "8 "],
  ],
};

/** Only as the last word: "il fait chaud" ticks nothing. */
const DONE = {
  fr: / (fait|faite|faites|valide|validee|valider|termine|terminee|c est bon) $/,
  en: / (done|finished|complete|completed) $/,
} as const;
/** Only as the whole sentence. */
const GO = {
  fr: /^ (?:ok |allez |serie )*(je repars|je reprends|c est reparti|on y va|suivante?|go) $/,
  en: /^ (?:ok |next )*(let s go|go|next|set|ready) $/,
} as const;

/**
 * Read one sentence. Anything unsure is left out, never guessed: two bare numbers are a load and
 * reps, but one alone is only taken when the Exercise leaves a single possible meaning.
 */
export function parseSet(text: string, lang: VoiceLanguage, kind: LoadKind, resting = false): Heard {
  let rest = ` ${digits(text, lang)} `;
  for (const [sound, number] of SOUNDS[lang]) rest = rest.replace(sound, number);
  const heard: Heard = {};
  /** Take the first match out of the sentence, so no number is read twice. */
  const take = (pattern: string): RegExpExecArray | null => {
    const m = new RegExp(pattern).exec(rest);
    if (m) rest = `${rest.slice(0, m.index)} , ${rest.slice(m.index + m[0].length)}`;
    return m;
  };

  if (DONE[lang].test(rest)) heard.done = true;
  if (GO[lang].test(rest)) heard.go = true;

  const rpe = take(String.raw`(?<![a-z])${RPE} ?(?:a |de |of |at )?${N}`);
  if (rpe && RPE_OPTIONS.includes(Number(rpe[1]))) heard.rpe = Number(rpe[1]);

  if (kind === "timed") {
    const minutes = take(String.raw`\b${N} ?(?:minutes?|mins?|mn)\b(?: (?:et |and )?${N}(?! ?${KG}))?(?: ?(?:secondes?|seconds?|secs?|s)\b)?`);
    if (minutes) heard.seconds = Number(minutes[1]) * 60 + Number(minutes[2] ?? 0);
    else {
      const seconds = take(String.raw`\b${N} ?(?:secondes?|seconds?|secs?|s)\b`);
      if (seconds) heard.seconds = Number(seconds[1]);
    }
  }

  const reps = kind === "timed" ? null : take(String.raw`\b${N} ?${REPS}`);
  if (reps) heard.reps = Number(reps[1]);

  if (kind !== "bodyweight") {
    const more = lang === "fr" ? "plus|ajoute|rajoute|\\+" : "plus|add|\\+";
    const less = lang === "fr" ? "moins|enleve|retire|-" : "minus|remove|less|-";
    const load = take(String.raw`(?:(?<![a-z])(${more}|${less}) ?)?(?<![\d.])${N} ?${KG}`);
    if (load) setLoad(heard, kind, load[1], Number(load[2]), new RegExp(`^(?:${less})$`));
    else if (kind === "weighted_bodyweight") {
      const added = take(String.raw`(?<![a-z])(?:plus|\+) ?${N}`); // "plus 25" is how the load is said
      if (added) heard.load = Number(added[1]);
    }
  }

  // "80 fois 5", then numbers with no word of their own.
  if (kind !== "timed" && kind !== "bodyweight" && heard.load === undefined && heard.loadBy === undefined && heard.reps === undefined) {
    const both = take(String.raw`(?<![\d.])${N} (?:${TIMES} )?${N}(?![\d.])`);
    if (both) {
      heard.load = Number(both[1]);
      heard.reps = Number(both[2]);
    }
  }
  const bare = rest.match(/(?<![\d.])\d+(?:\.\d+)?(?![\d.])/g) ?? [];
  if (bare.length === 1) {
    const n = Number(bare[0]);
    const loadSaid = heard.load !== undefined || heard.loadBy !== undefined;
    if (kind === "timed") heard.seconds ??= n;
    // After "80 kilos" the other number can only be the reps; at rest, or with no load, it is too.
    else if (heard.reps === undefined && (loadSaid || resting || kind === "bodyweight")) heard.reps = n;
    else if (heard.reps !== undefined && !loadSaid && !resting && kind !== "bodyweight") heard.load = n;
  }
  return checked(heard);
}

function setLoad(heard: Heard, kind: LoadKind, sign: string | undefined, kg: number, less: RegExp) {
  const minus = sign !== undefined && less.test(sign);
  // On these the sign is part of the load itself: "+25" of added weight, "−20" of assistance.
  const own = (kind === "weighted_bodyweight" && !minus) || (kind === "assisted" && minus);
  if (sign === undefined || own) heard.load = kg;
  else heard.loadBy = minus ? -kg : kg;
}

/** Drop what no set can hold, such as half a rep. */
function checked(heard: Heard): Heard {
  const { load, loadBy, reps, seconds } = heard;
  if (load !== undefined && load > MAX_LOAD_KG) delete heard.load;
  if (loadBy !== undefined && Math.abs(loadBy) > MAX_LOAD_KG) delete heard.loadBy;
  if (reps !== undefined && (!Number.isInteger(reps) || reps > 999)) delete heard.reps;
  if (seconds !== undefined && seconds > MAX_LOAD_KG) delete heard.seconds;
  return heard;
}

/** The recogniser gives several readings, best first: the first one that says the most. */
export function bestReading(readings: readonly string[], lang: VoiceLanguage, kind: LoadKind, resting = false): { text: string; heard: Heard } {
  let best = { text: readings[0] ?? "", heard: {} as Heard };
  for (const text of readings) {
    const heard = parseSet(text, lang, kind, resting);
    if (Object.keys(heard).length > Object.keys(best.heard).length) best = { text, heard };
  }
  return best;
}
