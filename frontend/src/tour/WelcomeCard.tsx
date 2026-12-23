import { useTranslation } from "react-i18next";
import { Link } from "react-router";
import { tourPath } from "./steps";

/** First thing on the Workout tab of someone new. A guest's demo is already filled, so it only offers the visit. */
export function WelcomeCard({ guest, onDismiss }: { guest: boolean; onDismiss: () => void }) {
  const { t } = useTranslation();
  return (
    <section aria-labelledby="welcome-title" className="panel-hot flex flex-col gap-3 p-4">
      <h2 id="welcome-title" className="title text-2xl">
        {t("tour.welcome.title")}
      </h2>
      <p>{t(guest ? "tour.welcome.guest" : "tour.welcome.text")}</p>
      <Link to={tourPath(0)} className="btn-primary">
        {t("tour.start")}
      </Link>
      <div className="flex flex-wrap items-center justify-between gap-x-4">
        {!guest && (
          <Link to="/program/list" className="flex min-h-11 items-center text-sm font-semibold underline">
            {t("tour.welcome.program")}
          </Link>
        )}
        <button type="button" className="min-h-11 text-sm underline" onClick={onDismiss}>
          {t("tour.welcome.dismiss")}
        </button>
      </div>
    </section>
  );
}
