import { type ReactNode, useEffect, useId, useRef } from "react";
import { useTranslation } from "react-i18next";

/** A panel from the bottom of the screen. Escape, the close button or a tap outside shuts it. */
export function Sheet({ title, subtitle, onClose, children }: { title: string; subtitle?: string; onClose: () => void; children: ReactNode }) {
  const { t } = useTranslation();
  const id = useId();
  const close = useRef<HTMLButtonElement>(null);
  useEffect(() => {
    const before = document.activeElement as HTMLElement | null;
    close.current?.focus({ preventScroll: true });
    return () => before?.focus?.({ preventScroll: true });
  }, []);
  return (
    <div
      role="presentation"
      className="fixed inset-0 z-30 flex items-end justify-center bg-black/50"
      onClick={(e) => e.target === e.currentTarget && onClose()}
      onKeyDown={(e) => e.key === "Escape" && onClose()}
    >
      <section
        role="dialog"
        aria-modal="true"
        aria-labelledby={id}
        className="cal-sheet flex max-h-[88dvh] w-full max-w-xl flex-col gap-3 overflow-y-auto border-t-[3px] border-hot bg-surface p-4 pb-[max(env(safe-area-inset-bottom),1rem)]"
      >
        <header className="flex items-start justify-between gap-2">
          <div className="min-w-0">
            <h2 id={id} className="lift-name text-xl">
              {title}
            </h2>
            {subtitle && <p className="mt-1 text-sm text-muted first-letter:uppercase">{subtitle}</p>}
          </div>
          <button ref={close} type="button" className="-mt-2 -mr-2 min-h-11 shrink-0 px-3 text-sm text-muted" onClick={onClose}>
            {t("calendar.close")}
          </button>
        </header>
        {children}
      </section>
    </div>
  );
}
