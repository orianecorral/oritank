import { useEffect } from "react";
import { useTranslation } from "react-i18next";
import { Link, NavLink, Outlet, useLocation, useMatch, useNavigationType } from "react-router";
import { GuestBanner } from "../auth/GuestBanner";
import { BannerRunner } from "../banner/BannerRunner";
import { useCatalogSync } from "../catalog/useCatalog";
import { DriveRunner } from "../drive/hooks";
import { GarminRunner } from "../health/hooks";
import { Tour } from "../tour/Tour";
import { SyncBadge, SyncRunner } from "../sync/SyncStatus";
import { VideoQueueRunner } from "../videos/hooks";
import { VideoQueueBar } from "../videos/QueueBar";
import { RunningWorkoutBar } from "../workouts/WorkoutClock";
import { Guard } from "./Guard";

const TABS = [
  { to: "/workout", key: "nav.workout", icon: "M4 11l8-7 8 7v9h-5v-6H9v6H4z" },
  { to: "/program", key: "nav.program", icon: "M5 5h14v14H5zM5 10h14M10 5v14" },
  { to: "/history", key: "nav.history", icon: "M12 8v4l3 2M4 5v4h4M4.5 9A8 8 0 1 1 4 12" },
  { to: "/progress", key: "nav.progress", icon: "M4 19l5-6 4 3 7-9" },
] as const;

function Icon({ path }: { path: string }) {
  return (
    <svg viewBox="0 0 24 24" className="h-6 w-6" fill="none" stroke="currentColor" strokeWidth={2} strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      <path d={path} />
    </svg>
  );
}

/** Fetch the Exercise Catalog once signed in, so the Workout picker works without visiting Exercises first. */
function CatalogSyncRunner() {
  useCatalogSync();
  return null;
}

export function Shell() {
  const { t } = useTranslation();
  const { pathname } = useLocation();
  const navigation = useNavigationType();
  // A page opened by a tap starts at its top; going back keeps the browser's own scroll position.
  useEffect(() => {
    if (navigation !== "POP") window.scrollTo?.({ top: 0 });
  }, [pathname, navigation]);
  const gym = useMatch("/workout/:workoutId/gym") !== null;
  // The Exercises are reached from the Program tab.
  const active = TABS.findIndex((tab) => (pathname.startsWith("/exercises") ? tab.to === "/program" : pathname.startsWith(tab.to)));
  // Gym Mode has the whole screen; syncing goes on behind it.
  const outlet = (
    <Guard resetOn={pathname}>
      <Outlet />
    </Guard>
  );
  const page = gym ? outlet : (
    <div className="mx-auto flex min-h-dvh max-w-xl flex-col [--bottom-bar:3.5rem] has-[[data-running]]:[--bottom-bar:7rem]">
      <header className="flex items-center justify-between px-4 pt-[max(env(safe-area-inset-top),0.75rem)] pb-2">
        <span className="border-l-4 border-hot pl-2 text-lg leading-none font-black [font-stretch:125%]">{t("app.name")}</span>
        <span className="flex items-center gap-1">
          <SyncBadge />
          <Link to="/settings" className="p-2 text-muted hover:text-text" aria-label={t("nav.settings")}>
          <Icon path="M12 15a3 3 0 100-6 3 3 0 000 6zM19 12a7 7 0 00-.1-1.2l2-1.6-2-3.4-2.4 1a7 7 0 00-2-1.2L14 3h-4l-.5 2.6a7 7 0 00-2 1.2l-2.4-1-2 3.4 2 1.6a7 7 0 000 2.4l-2 1.6 2 3.4 2.4-1a7 7 0 002 1.2L10 21h4l.5-2.6a7 7 0 002-1.2l2.4 1 2-3.4-2-1.6c.1-.4.1-.8.1-1.2z" />
        </Link>
        </span>
      </header>
      <GuestBanner />
      <VideoQueueBar />
      <main className="flex-1 px-4 pb-[calc(var(--bottom-bar)+env(safe-area-inset-bottom)+2.5rem)]">
        {outlet}
      </main>
      <nav className="fixed inset-x-0 bottom-0 border-t border-border bg-bg/90 backdrop-blur-sm pb-[env(safe-area-inset-bottom)]">
        <RunningWorkoutBar />
        <ul className="relative mx-auto grid max-w-xl grid-cols-4">
          <li
            aria-hidden="true"
            className="pointer-events-none absolute inset-y-0 left-0 w-1/4 border-t-[3px] border-hot bg-linear-to-b from-hot/40 to-transparent transition-[translate,opacity] duration-500 ease-(--ease-heavy)"
            style={{ translate: `${Math.max(active, 0) * 100}% 0`, opacity: active < 0 ? 0 : 1 }}
          />
          {TABS.map((tab, i) => (
            <li key={tab.to}>
              <NavLink
                to={tab.to}
                className={`flex min-h-14 flex-col items-center justify-center gap-0.5 relative pt-[3px] text-xs font-medium transition-colors ${i === active ? "text-text" : "text-muted"}`}
              >
                <Icon path={tab.icon} />
                {t(tab.key)}
              </NavLink>
            </li>
          ))}
        </ul>
      </nav>
      <Tour />
    </div>
  );
  return (
    <>
      <SyncRunner />
      <CatalogSyncRunner />
      <VideoQueueRunner />
      <GarminRunner />
      <DriveRunner />
      <BannerRunner />
      {page}
    </>
  );
}
