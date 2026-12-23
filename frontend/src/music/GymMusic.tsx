import { type ReactNode, useState } from "react";
import { useTranslation } from "react-i18next";
import { useLocation } from "react-router";
import { Sheet } from "../calendar/Sheet";
import { MusicIcon, SpotifyMark } from "./icons";
import { type Music, useMusic, useMusicAccount, useMusicLink, usePlaylists } from "./useMusic";

const SPOTIFY = "https://open.spotify.com";

/** Gym Mode must not read a slide of the finger in here as a swipe to the next set. */
function Shield({ children }: { children: ReactNode }) {
  return (
    <div className="contents" onTouchStart={(e) => e.stopPropagation()}>
      {children}
    </div>
  );
}

/** In Gym Mode's header until Spotify is linked: the way in. */
export function MusicButton() {
  const { t } = useTranslation();
  const link = useMusicLink();
  const [open, setOpen] = useState(false);
  if (link !== "off") return null;
  return (
    <Shield>
      <button type="button" aria-label={t("music.title")} className="grid size-12 shrink-0 place-items-center" onClick={() => setOpen(true)}>
        <MusicIcon name="note" />
      </button>
      {open && <ConnectSheet again={false} onClose={() => setOpen(false)} />}
    </Shield>
  );
}

/** One line under the header, on the set and on the Rest alike: the title, pause and next. */
export function MusicStrip() {
  const link = useMusicLink();
  if (link === "on") return <Strip />;
  if (link === "expired") return <Expired />;
  return null;
}

const row = "flex min-h-12 shrink-0 items-stretch border-b border-border";
const key = "grid min-h-12 w-13 shrink-0 place-items-center active:bg-text/15 disabled:opacity-30";

function Expired() {
  const { t } = useTranslation();
  const [open, setOpen] = useState(false);
  return (
    <Shield>
      <div className={row}>
        <button type="button" className="flex min-w-0 flex-1 items-center gap-3 px-4 text-left text-sm font-semibold" onClick={() => setOpen(true)}>
          <SpotifyMark />
          {t("music.problem.expired")}
        </button>
      </div>
      {open && <ConnectSheet again onClose={() => setOpen(false)} />}
    </Shield>
  );
}

function Strip() {
  const { t } = useTranslation();
  const music = useMusic();
  const [open, setOpen] = useState(false);
  const { now, problem, send } = music;
  const offline = problem === "offline";
  return (
    <Shield>
      <section aria-label={t("music.title")} className={row}>
        <button
          type="button"
          aria-haspopup="dialog"
          className="flex min-w-0 flex-1 items-center gap-3 pl-4 text-left active:bg-text/10"
          onClick={() => setOpen(true)}
        >
          <SpotifyMark />
          <span className="min-w-0 leading-tight">
            <span className="block truncate text-sm font-semibold">{now?.title ?? t(music.loading ? "common.loading" : "music.nothing")}</span>
            <span className="block truncate text-xs text-muted">{problem ? t(`music.problem.${problem}`) : (now?.by ?? t("music.choose"))}</span>
          </span>
        </button>
        <button
          type="button"
          aria-label={t(now?.playing ? "music.pause" : "music.play")}
          className={key}
          disabled={offline}
          onClick={() => send({ do: now?.playing ? "pause" : "play" })}
        >
          <MusicIcon name={now?.playing ? "pause" : "play"} />
        </button>
        <button type="button" aria-label={t("music.next")} className={key} disabled={offline || !now} onClick={() => send({ do: "next" })}>
          <MusicIcon name="next" />
        </button>
      </section>
      {open && <PlayerSheet music={music} onClose={() => setOpen(false)} />}
    </Shield>
  );
}

function PlayerSheet({ music, onClose }: { music: Music; onClose: () => void }) {
  const { t } = useTranslation();
  const lists = usePlaylists();
  const { now, problem, send } = music;
  const offline = problem === "offline";
  const big = "grid min-h-16 flex-1 place-items-center border border-text/35 active:bg-text/15 disabled:opacity-30";
  return (
    <Sheet title={t("music.title")} onClose={onClose}>
      <div className="flex items-start gap-3">
        <SpotifyMark className="size-8" />
        <div className="min-w-0">
          <p className="font-semibold break-words">{now?.title ?? t("music.nothing")}</p>
          {now && <p className="text-sm break-words text-muted">{now.by}</p>}
          {now?.device && <p className="text-sm text-muted">{t("music.on", { device: now.device })}</p>}
        </div>
      </div>
      <div className="flex shrink-0 gap-2">
        <button type="button" aria-label={t("music.previous")} className={big} disabled={offline || !now} onClick={() => send({ do: "previous" })}>
          <MusicIcon name="previous" className="size-7" />
        </button>
        <button
          type="button"
          aria-label={t(now?.playing ? "music.pause" : "music.play")}
          className={big}
          disabled={offline}
          onClick={() => send({ do: now?.playing ? "pause" : "play" })}
        >
          <MusicIcon name={now?.playing ? "pause" : "play"} className="size-7" />
        </button>
        <button type="button" aria-label={t("music.next")} className={big} disabled={offline || !now} onClick={() => send({ do: "next" })}>
          <MusicIcon name="next" className="size-7" />
        </button>
      </div>
      {problem && (
        <p role="alert" className="border-l-4 border-hot pl-3 text-sm">
          {t(`music.help.${problem}`)}
        </p>
      )}
      <a href={now?.url ?? SPOTIFY} target="_blank" rel="noreferrer" className="btn-secondary shrink-0">
        {t("music.open")}
      </a>
      {lists.data && lists.data.length > 0 && (
        <div>
          <h3 className="text-sm font-semibold text-muted">{t("music.playlists")}</h3>
          <ul>
            {lists.data.map((list) => (
              <li key={list.uri} className="border-t border-border first:border-t-0">
                <button
                  type="button"
                  aria-label={t("music.playList", { name: list.name })}
                  className="flex min-h-13 w-full items-center justify-between gap-3 text-left active:bg-text/10 disabled:opacity-30"
                  disabled={offline}
                  onClick={() => send({ do: "play", uri: list.uri })}
                >
                  <span className="min-w-0 font-semibold break-words">{list.name}</span>
                  <MusicIcon name="play" className="size-5 shrink-0" />
                </button>
              </li>
            ))}
          </ul>
        </div>
      )}
    </Sheet>
  );
}

function ConnectSheet({ again, onClose }: { again: boolean; onClose: () => void }) {
  const { t } = useTranslation();
  const { pathname } = useLocation();
  const { connect } = useMusicAccount();
  return (
    <Sheet title={t("music.title")} onClose={onClose}>
      <p>{t(again ? "music.help.expired" : "music.intro")}</p>
      <p className="text-sm text-muted">{t("music.privacy")}</p>
      <button type="button" className="btn-primary min-h-14 shrink-0" onClick={() => void connect(pathname)}>
        {t("music.connect")}
      </button>
    </Sheet>
  );
}
