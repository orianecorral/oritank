import { useTranslation } from "react-i18next";
import { Sheet } from "../calendar/Sheet";
import { formatNumber } from "../workouts/format";
import { ALL_PLATES, BARS, type Loading, type PlateSet } from "./plates";

const HEIGHT = (kg: number) => 26 + Math.min(1, Math.sqrt(kg / 25)) * 38;
const WIDTH = (kg: number) => (kg >= 10 ? 13 : kg >= 2.5 ? 10 : 7);

/** The plates to load, drawn on the end of a bar (or hung in a row from the belt), then written. */
export function PlatesToLoad({ loading, onOpen }: { loading: Loading; onOpen: () => void }) {
  const { t, i18n } = useTranslation();
  const { plates, missing, on } = loading;
  const list = plates.map((p) => formatNumber(p, i18n.language)).join(" + ");
  const starts = plates.map((_, i) => 34 + plates.slice(0, i).reduce((x, p) => x + WIDTH(p) + 2, 0));
  const width = 34 + plates.reduce((x, p) => x + WIDTH(p) + 2, 0) + 26;
  return (
    <button type="button" onClick={onOpen} className="flex min-h-16 w-full items-center gap-3 border border-border px-3 py-1 text-left active:bg-text/10">
      <svg viewBox={`0 0 ${width} 68`} className="h-14 max-w-[45%] shrink-0" aria-hidden="true">
        <rect x="0" y="31" width={width} height="6" className="fill-muted" />
        <rect x="26" y="25" width="6" height="18" className="fill-muted" />
        {plates.map((p, i) => (
          <rect key={i} x={starts[i]} y={34 - HEIGHT(p) / 2} width={WIDTH(p)} height={HEIGHT(p)} className={p >= 15 ? "fill-hot" : "fill-text"} />
        ))}
      </svg>
      <span className="flex min-w-0 flex-col">
        <span className="text-sm text-muted">{t(on === "bar" ? "gym.plates.perSide" : "gym.plates.belt")}</span>
        <span className="figure text-2xl leading-tight">{list || t("gym.plates.barOnly")}</span>
        {missing > 0 && <span className="text-sm text-accent">{t("gym.plates.missing", { kg: formatNumber(missing, i18n.language) })}</span>}
      </span>
    </button>
  );
}

/** Which bar and plates the gym has, so the app only asks for plates that exist. */
export function PlatesSheet({ value, onChange, onClose }: { value: PlateSet; onChange: (value: PlateSet) => void; onClose: () => void }) {
  const { t, i18n } = useTranslation();
  const chip = (on: boolean) =>
    `figure min-h-12 border text-xl ${on ? "border-hot bg-hot-fill text-accent-text" : "border-border text-muted line-through"}`;
  const kg = (n: number) => t("gym.kg", { kg: formatNumber(n, i18n.language) });
  return (
    <Sheet title={t("gym.plates.title")} subtitle={t("gym.plates.hint")} onClose={onClose}>
      <fieldset>
        <legend className="mb-1 text-sm font-semibold">{t("gym.plates.bar")}</legend>
        <div className="grid grid-cols-3 gap-2">
          {BARS.map((bar) => (
            <button key={bar} type="button" aria-pressed={value.bar === bar} className={chip(value.bar === bar).replace(" line-through", "")} onClick={() => onChange({ ...value, bar })}>
              {kg(bar)}
            </button>
          ))}
        </div>
      </fieldset>
      <fieldset>
        <legend className="mb-1 text-sm font-semibold">{t("gym.plates.plates")}</legend>
        <div className="grid grid-cols-4 gap-2">
          {ALL_PLATES.map((p) => {
            const on = value.plates.includes(p);
            return (
              <button
                key={p}
                type="button"
                aria-pressed={on}
                className={chip(on)}
                onClick={() => onChange({ ...value, plates: on ? value.plates.filter((x) => x !== p) : [...value.plates, p] })}
              >
                {kg(p)}
              </button>
            );
          })}
        </div>
      </fieldset>
    </Sheet>
  );
}
