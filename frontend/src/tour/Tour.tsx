import { useEffect, useRef } from "react";
import { useTranslation } from "react-i18next";
import { useLocation, useNavigate } from "react-router";
import { Miniature } from "./Miniature";
import { STEPS, stepOf, tourPath } from "./steps";
import { useTourSeen } from "./useTourSeen";

/**
 * The Guided Tour: the real tabs one after the other, each with a card that says what it is for.
 * It only shows things: nothing is logged or created along the way.
 */
export function Tour() {
  const { pathname, search } = useLocation();
  const index = stepOf(pathname, search);
  return index === null ? null : <TourCard index={index} />;
}

function TourCard({ index }: { index: number }) {
  const { t } = useTranslation();
  const navigate = useNavigate();
  const { markSeen } = useTourSeen();
  const heading = useRef<HTMLHeadingElement>(null);
  const step = STEPS[index]!;
  const last = index === STEPS.length - 1;
  useEffect(() => heading.current?.focus({ preventScroll: true }), [index]);

  // Steps replace each other in the browser's history: its back button leaves the tour in one go.
  const go = (to: number) => navigate(tourPath(to), { replace: true });
  function leave() {
    markSeen();
    navigate("/workout", { replace: true });
  }

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-labelledby="tour-title"
      className="fixed inset-0 z-30 flex flex-col"
      onKeyDown={(e) => e.key === "Escape" && leave()}
    >
      <div className="flex min-h-0 flex-1 flex-col justify-end bg-linear-to-t from-black/80 from-45% to-black/25 px-3 pt-16">
        <div className="mx-auto flex max-h-full w-full max-w-xl flex-col gap-3 overflow-y-auto border-t-[3px] border-hot bg-surface p-4">
          <div className="flex items-center justify-between gap-3">
            <p className="text-sm text-muted">{t("tour.count", { n: index + 1, total: STEPS.length })}</p>
            {!last && (
              <button type="button" className="-my-2 -mr-2 min-h-11 px-3 text-sm text-muted" onClick={leave}>
                {t("tour.leave")}
              </button>
            )}
          </div>
          <Miniature key={step.id} step={step.id} />
          <h2 ref={heading} id="tour-title" tabIndex={-1} className="title text-2xl outline-none">
            {t(`tour.${step.id}.title`)}
          </h2>
          <p aria-live="polite" className="min-h-18">
            {t(`tour.${step.id}.text`)}
          </p>
          <div className="grid grid-cols-2 gap-2">
            {index > 0 ? (
              <button type="button" className="btn-secondary" onClick={() => go(index - 1)}>
                {t("tour.previous")}
              </button>
            ) : (
              <span />
            )}
            <button type="button" className="btn-primary" onClick={() => (last ? leave() : go(index + 1))}>
              {t(last ? "tour.finish" : "tour.next")}
            </button>
          </div>
        </div>
      </div>
      {/* The bottom bar shows through here, undimmed, with an arrow on the tab in question. */}
      <div className="mx-auto h-[calc(var(--bottom-bar)+env(safe-area-inset-bottom))] w-full max-w-xl">
        {step.tab !== null && (
          <div className="flex w-1/4 justify-center transition-[translate] duration-500 ease-(--ease-heavy)" style={{ translate: `${step.tab * 100}% 0` }}>
            <svg viewBox="0 0 20 10" className="w-6 fill-hot" aria-hidden="true">
              <path d="M0 0h20L10 10z" />
            </svg>
          </div>
        )}
      </div>
    </div>
  );
}
