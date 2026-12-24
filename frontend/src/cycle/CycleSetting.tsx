import { useTranslation } from "react-i18next";
import { Link } from "react-router";
import { localDb } from "../db/local";
import { ConfirmButton } from "../workouts/ConfirmButton";
import { useLogWrite } from "../workouts/hooks";
import { useCycle } from "./hooks";
import { deletePeriods, setCycleOn } from "./repo";

/** Settings: turn the menstrual cycle on or off, and erase it. Off until asked for. */
export function CycleSetting() {
  const { t } = useTranslation();
  const write = useLogWrite();
  const cycle = useCycle();
  if (!cycle) return null;
  const show = (on: boolean) => void write(() => setCycleOn(localDb, on));
  return (
    <section aria-labelledby="cycle-title" className="flex flex-col gap-3 text-sm">
      <div className="flex flex-col gap-1">
        <h2 id="cycle-title" className="font-medium">
          {t("cycle.title")}
        </h2>
        <p className="text-muted">{t(cycle.on ? "cycle.isOn" : "cycle.pitch")}</p>
        {!cycle.on && <p className="text-muted">{t("cycle.consent")}</p>}
      </div>
      {cycle.on && (
        <Link to="/cycle" className="btn-secondary">
          {t("cycle.open")}
        </Link>
      )}
      <button type="button" className="btn-secondary" onClick={() => show(!cycle.on)}>
        {t(cycle.on ? "cycle.hide" : "cycle.turnOn")}
      </button>
      {cycle.periods.length > 0 && (
        <ConfirmButton
          className="btn-secondary border-danger"
          label={t("cycle.erase")}
          confirmLabel={t("cycle.confirmErase")}
          onConfirm={() =>
            void write(async () => {
              await deletePeriods(localDb, new Date());
              await setCycleOn(localDb, false);
            })
          }
        />
      )}
    </section>
  );
}
