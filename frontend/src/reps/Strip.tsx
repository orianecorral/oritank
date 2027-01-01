import { useTranslation } from "react-i18next";
import { formatNumber } from "../workouts/format";
import { useImageUrls } from "./hooks";
import { BONES, type Movement, type Rep, type RepImage, type RepReview } from "./types";

type Measure = { key: string; text: (rep: Rep) => string | null };

/** The measures worth reading for each movement, in words of the current language. */
function useMeasures(movement: Movement): Measure[] {
  const { t, i18n } = useTranslation();
  const tenth = new Intl.NumberFormat(i18n.language, { minimumFractionDigits: 1, maximumFractionDigits: 1 });
  const seconds = (v: number | null) => (v === null ? null : t("reps.seconds", { n: tenth.format(v) }));
  const share = (v: number | null) => (v === null ? null : t("reps.share", { n: Math.round(v * 100) }));
  // To the nearest 5°: the camera does not see finer than that.
  const degrees = (v: number | null) => (v === null ? null : t("reps.degrees", { n: formatNumber(Math.round(v / 5) * 5, i18n.language) }));
  const all = {
    depth: { key: "depth", text: (r: Rep) => share(r.range) },
    height: { key: "height", text: (r: Rep) => share(r.range) },
    up: { key: "up", text: (r: Rep) => seconds(r.up_s) },
    down: { key: "down", text: (r: Rep) => seconds(r.down_s) },
    hip: { key: "hip", text: (r: Rep) => degrees(r.hip_deg) },
    line: { key: "line", text: (r: Rep) => degrees(r.line_deg) },
  };
  return {
    squat: [all.depth, all.down, all.up],
    pull: [all.height, all.up],
    dip: [all.depth, all.line],
    muscle_up: [all.hip, all.line, all.up],
  }[movement];
}

type Props = {
  review: RepReview;
  images: readonly RepImage[];
  step: number;
  feet: boolean;
  lines: boolean;
  label: string;
  onOpen?: (rep: number) => void;
};

/** The reps of one set side by side, all at the same moment, with their measures under them. */
export function Strip({ review, images, step, feet, lines, label, onOpen }: Props) {
  const { t } = useTranslation();
  const urls = useImageUrls(images);
  const measures = useMeasures(review.movement);
  return (
    <ol aria-label={label} className="-mx-4 flex snap-x scroll-px-4 gap-2 overflow-x-auto px-4 pb-2">
      {review.reps.map((rep, n) => {
        const shot = images.find((i) => i.rep === n && i.step === step);
        const url = urls.get(`${n}/${step}`);
        const src = feet ? url?.feet : url?.image;
        return (
          <li key={n} className="flex max-w-[48%] min-w-[30%] flex-1 snap-start flex-col gap-1.5">
            {images.length > 0 && (
              <button
                type="button"
                className="relative block w-full overflow-hidden border border-border bg-black"
                style={{ aspectRatio: feet ? "1" : `${images[0]!.width} / ${images[0]!.height}` }}
                aria-label={t("reps.open", { n: n + 1 })}
                onClick={() => onOpen?.(n)}
                disabled={!onOpen}
              >
                {src && <img src={src} alt="" draggable={false} className="absolute inset-0 h-full w-full object-contain" />}
                {shot && lines && !feet && <Lines shot={shot} />}
              </button>
            )}
            <p className="text-xs font-bold tracking-wide text-accent uppercase">{t("reps.rep", { n: n + 1 })}</p>
            <dl className="flex flex-col gap-1">
              {measures.map((m) => (
                <div key={m.key}>
                  <dt className="text-xs text-muted">{t(`reps.measure.${m.key}`)}</dt>
                  <dd className="figure text-xl leading-5 whitespace-nowrap">{m.text(rep) ?? t("reps.unseen")}</dd>
                </div>
              ))}
            </dl>
          </li>
        );
      })}
    </ol>
  );
}

/** The body's lines over an image. */
export function Lines({ shot }: { shot: RepImage }) {
  const { width, height, joints } = shot;
  return (
    <svg viewBox={`0 0 ${width} ${height}`} className="pointer-events-none absolute inset-0 h-full w-full" aria-hidden="true">
      {BONES.map(([a, b]) => {
        const [from, to] = [joints[a], joints[b]];
        if (!from || !to || Math.min(from[2], to[2]) < 0.3) return null;
        return (
          <line
            key={`${a}-${b}`}
            x1={from[0] * width}
            y1={from[1] * height}
            x2={to[0] * width}
            y2={to[1] * height}
            stroke="#ff3b2f"
            strokeWidth={Math.max(width, height) / 130}
            strokeLinecap="round"
          />
        );
      })}
    </svg>
  );
}
