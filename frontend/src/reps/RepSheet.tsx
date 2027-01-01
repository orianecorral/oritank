import { useEffect, useId, useMemo, useState } from "react";
import { useTranslation } from "react-i18next";
import { useImageUrls } from "./hooks";
import { Lines } from "./Strip";
import type { RepImage, RepReview } from "./types";

const SLOW = 0.4;
/** Shown before and after the rep, in seconds. */
const LEAD = 0.3;

type Props = {
  review: RepReview;
  images: readonly RepImage[];
  rep: number;
  step: number;
  feet: boolean;
  lines: boolean;
  /** The video, while the app still holds it. */
  film: Blob | null;
  onRep: (rep: number) => void;
  onClose: () => void;
};

/** One rep as large as the screen allows, and in slow motion while its video is at hand. */
export function RepSheet({ review, images, rep, step, feet, lines, film, onRep, onClose }: Props) {
  const { t } = useTranslation();
  const titleId = useId();
  const [slow, setSlow] = useState(false);
  const shots = useMemo(() => images.filter((i) => i.rep === rep && i.step === step), [images, rep, step]);
  const url = useImageUrls(shots).get(`${rep}/${step}`);
  const shot = shots[0];
  const src = feet ? url?.feet : url?.image;
  const shown = review.reps[rep]!;
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => e.key === "Escape" && onClose();
    document.addEventListener("keydown", onKey);
    return () => document.removeEventListener("keydown", onKey);
  }, [onClose]);

  return (
    <div
      className="fixed inset-0 z-20 flex flex-col bg-bg px-4 pt-[max(env(safe-area-inset-top),0.5rem)] pb-[max(env(safe-area-inset-bottom),1rem)]"
      role="presentation"
    >
      <section role="dialog" aria-modal="true" aria-labelledby={titleId} className="mx-auto flex min-h-0 w-full max-w-xl flex-1 flex-col gap-3">
        <header className="flex items-center justify-between gap-2">
          <h2 id={titleId} className="lift-name">
            {t("reps.rep", { n: rep + 1 })}
          </h2>
          <button type="button" className="min-h-11 px-3 text-sm text-muted" onClick={onClose}>
            {t("reps.close")}
          </button>
        </header>
        <div className="relative min-h-0 flex-1 bg-black">
          {slow && film ? (
            <SlowRep key={rep} film={film} from={shown.at_s} lasts={shown.lasts_s} label={t("reps.replay", { n: rep + 1 })} />
          ) : (
            src && (
              <>
                <img src={src} alt={t("reps.image", { n: rep + 1 })} className="absolute inset-0 h-full w-full object-contain" />
                {/* The drawing keeps the image's proportions, so both are fitted the same way. */}
                {shot && lines && !feet && <Lines shot={shot} />}
              </>
            )
          )}
        </div>
        {review.reps.length > 1 && (
          <div className="flex flex-wrap gap-2">
            {review.reps.map((_, n) => (
              <button
                key={n}
                type="button"
                aria-pressed={n === rep}
                aria-label={t("reps.rep", { n: n + 1 })}
                className={`figure h-12 min-w-12 flex-1 border text-2xl ${n === rep ? "border-hot bg-hot-fill text-accent-text" : "border-border text-muted"}`}
                onClick={() => onRep(n)}
              >
                {n + 1}
              </button>
            ))}
          </div>
        )}
        {film ? (
          <button type="button" className="btn-secondary" aria-pressed={slow} onClick={() => setSlow(!slow)}>
            {t(slow ? "reps.still" : "reps.slow")}
          </button>
        ) : (
          <p className="text-sm text-muted">{t("reps.slowHint")}</p>
        )}
      </section>
    </div>
  );
}

/** One rep of the video, slowed down, over and over. */
function SlowRep({ film, from, lasts, label }: { film: Blob; from: number; lasts: number; label: string }) {
  // Made in an effect, not during render: a video whose address was given back never plays.
  const [url, setUrl] = useState<string | null>(null);
  useEffect(() => {
    const made = URL.createObjectURL(film);
    // eslint-disable-next-line react-hooks/set-state-in-effect -- the address belongs to this mount
    setUrl(made);
    return () => URL.revokeObjectURL(made);
  }, [film]);
  const start = Math.max(0, from - LEAD);
  if (!url) return null;
  return (
    <video
      src={url}
      className="absolute inset-0 h-full w-full object-contain"
      aria-label={label}
      muted
      playsInline
      autoPlay
      onLoadedMetadata={(e) => {
        e.currentTarget.playbackRate = SLOW;
        e.currentTarget.currentTime = start;
      }}
      onTimeUpdate={(e) => {
        if (e.currentTarget.currentTime > from + lasts + LEAD) e.currentTarget.currentTime = start;
      }}
      onEnded={(e) => {
        e.currentTarget.currentTime = start;
        void e.currentTarget.play().catch(() => undefined);
      }}
    />
  );
}
