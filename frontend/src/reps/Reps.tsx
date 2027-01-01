import { useEffect, useState } from "react";
import { useTranslation } from "react-i18next";
import type { LoadKind } from "../catalog/types";
import { describeSet } from "../workouts/format";
import { useReviewImages } from "./hooks";
import { findings } from "./measure";
import { RepSheet } from "./RepSheet";
import { type Earlier, filmOf } from "./repo";
import { Strip } from "./Strip";
import { FOLD, LAST, type Movement, type RepImage, type RepReview, TURN } from "./types";

/** The moments worth a button, per movement, in the order they happen. */
const MOMENTS: Record<Movement, readonly number[]> = {
  squat: [0, TURN, 9],
  pull: [0, 3, TURN],
  dip: [0, TURN, LAST],
  muscle_up: [0, FOLD, TURN],
};
/** Where a set opens: the moment that says the most. */
const FIRST: Record<Movement, number> = { squat: TURN, pull: TURN, dip: TURN, muscle_up: FOLD };
const PLAY_MS = 220;

type Props = { review: RepReview; images: RepImage[]; earlier: Earlier[]; kind: LoadKind };

/** A set's reps at one moment of the movement, which a button, a slider or playing changes for all. */
export function Reps({ review, images, earlier, kind }: Props) {
  const { t, i18n } = useTranslation();
  const { movement } = review;
  const [step, setStep] = useState(FIRST[movement]);
  const [playing, setPlaying] = useState(false);
  const [feet, setFeet] = useState(false);
  const [lines, setLines] = useState(movement === "dip" || movement === "muscle_up");
  const [open, setOpen] = useState<number | null>(null);
  const [otherId, setOtherId] = useState<string | null>(null);
  const other = earlier.find((e) => e.review.id === otherId && e.review.movement === movement);
  const otherImages = useReviewImages(other?.review.id ?? null).data;

  useEffect(() => {
    if (!playing) return;
    const timer = setInterval(() => setStep((s) => (s >= LAST ? 0 : s + 1)), PLAY_MS);
    return () => clearInterval(timer);
  }, [playing]);

  const go = (to: number) => {
    setPlaying(false);
    setStep(to);
  };
  const tenth = new Intl.NumberFormat(i18n.language, { minimumFractionDigits: 1, maximumFractionDigits: 1 });
  const date = (day: string) =>
    new Intl.DateTimeFormat(i18n.language, { dateStyle: "medium", timeZone: "UTC" }).format(new Date(`${day}T00:00:00Z`));
  const chip = (on: boolean) =>
    `min-h-11 flex-1 border px-2 text-sm font-medium disabled:opacity-50 ${on ? "border-hot bg-hot-fill text-accent-text" : "border-border text-muted"}`;
  const facts = findings(review.reps);
  const shorter = movement === "pull" || movement === "muscle_up" ? "shorter_height" : "shorter_depth";

  return (
    <div className="flex flex-col gap-4">
      {facts.length > 0 && (
        <ul className="flex flex-col gap-1 border-l-2 border-accent pl-3">
          {facts.map((f) => (
            <li key={f.kind}>
              {f.kind === "slower"
                ? t("reps.found.slower", { from: tenth.format(f.from), to: tenth.format(f.to) })
                : t(`reps.found.${shorter}`, { rep: f.rep, percent: f.percent })}
            </li>
          ))}
        </ul>
      )}

      {images.length > 0 && (
        <div role="group" aria-label={t("reps.moment")} className="flex gap-2">
          {MOMENTS[movement].map((m) => (
            <button key={m} type="button" aria-pressed={step === m && !playing} className={chip(step === m && !playing)} onClick={() => go(m)}>
              {t(`reps.at.${movement}.${m}`)}
            </button>
          ))}
        </div>
      )}

      <Strip review={review} images={images} step={step} feet={feet} lines={lines} label={t("reps.strip")} onOpen={setOpen} />

      {images.length > 0 && (
        <>
          <div className="flex items-center gap-3">
            <button type="button" className="btn-secondary min-w-24" onClick={() => setPlaying(!playing)}>
              {t(playing ? "reps.pause" : "reps.play")}
            </button>
            <input
              type="range"
              min={0}
              max={LAST}
              value={step === FOLD ? TURN / 2 : step}
              aria-label={t("reps.moment")}
              className="h-11 min-w-0 flex-1 touch-none accent-hot"
              onChange={(e) => go(Number(e.target.value))}
            />
          </div>
          <div role="group" aria-label={t("reps.look")} className="flex gap-2">
            <button type="button" aria-pressed={lines && !feet} className={chip(lines && !feet)} disabled={feet} onClick={() => setLines(!lines)}>
              {t("reps.lines")}
            </button>
            {images.some((i) => i.feet) && (
              <button type="button" aria-pressed={feet} className={chip(feet)} onClick={() => setFeet(!feet)}>
                {t("reps.feet")}
              </button>
            )}
          </div>
        </>
      )}

      <p className="text-sm text-muted">{`${t(`reps.about.${movement}`)} ${t("reps.estimate")}`}</p>

      {earlier.length > 0 && (
        <div className="flex flex-col gap-2">
          <label className="flex flex-col gap-1">
            <span className="font-semibold">{t("reps.compare")}</span>
            <select className="field" value={otherId ?? ""} onChange={(e) => setOtherId(e.target.value || null)}>
              <option value="">{t("reps.compareNone")}</option>
              {earlier.map((e) => (
                <option key={e.review.id} value={e.review.id}>
                  {t("reps.compareOption", { date: date(e.day), load: describeSet(kind, e.set, t, i18n.language) })}
                </option>
              ))}
            </select>
          </label>
          {other && otherImages && (
            <>
              {otherImages.length === 0 && <p className="text-sm text-muted">{t("reps.noImagesShort")}</p>}
              <Strip review={other.review} images={otherImages} step={step} feet={feet} lines={lines} label={date(other.day)} />
            </>
          )}
        </div>
      )}

      {open !== null && (
        <RepSheet
          review={review}
          images={images}
          rep={open}
          step={step}
          feet={feet}
          lines={lines}
          film={filmOf(review.set_id)}
          onRep={setOpen}
          onClose={() => setOpen(null)}
        />
      )}
    </div>
  );
}
