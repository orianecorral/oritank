import { useMutation, useQueryClient } from "@tanstack/react-query";
import { type FormEvent, useState } from "react";
import { useTranslation } from "react-i18next";
import { addDays } from "../calendar/logic";
import { localDb } from "../db/local";
import { useOnline } from "../lib/useOnline";
import { ConfirmButton } from "../workouts/ConfirmButton";
import { LOG_KEY } from "../workouts/hooks";
import { localDate } from "../workouts/logic";
import { LINK_KEY, useGarminLink, useHealthDays } from "./hooks";
import { connect, disconnect, eraseMeasures, type GarminLink, isDead, type Refresh, refresh } from "./link";

const KEY_PAGE = "https://connect.garmin.com/app/settings/personalApiToken";
/** What Garmin offers when the key is made. */
const LIFETIMES = [365, 180, 90, 30];
/** Days before the end when the new key is worth asking for. */
const WARN_DAYS = 14;

/** Settings: the watch. Its key, how fresh the data is, and the way out. */
export function GarminSetting() {
  const { t } = useTranslation();
  const queryClient = useQueryClient();
  const link = useGarminLink().data;
  const days = useHealthDays().data;
  const [replacing, setReplacing] = useState(false);
  const settle = async () => {
    await queryClient.invalidateQueries({ queryKey: LINK_KEY });
    await queryClient.invalidateQueries({ queryKey: LOG_KEY });
  };
  const update = useMutation({ mutationFn: () => refresh(localDb, new Date()), onSettled: settle });
  const remove = useMutation({ mutationFn: () => disconnect(localDb), onSettled: settle });
  const erase = useMutation({ mutationFn: () => eraseMeasures(localDb), onSettled: settle });
  if (link === undefined) return null;

  async function connected() {
    setReplacing(false);
    await settle();
    update.mutate();
  }

  return (
    <section aria-labelledby="garmin-title" className="flex flex-col gap-3 text-sm">
      <div className="flex flex-col gap-1">
        <h2 id="garmin-title" className="font-medium">
          {t("garmin.title")}
        </h2>
        {!link && <p className="text-muted">{t("garmin.pitch")}</p>}
        {link && <State link={link} />}
      </div>
      {link && !replacing ? (
        <>
          {update.data && update.data !== "off" && !link.refused && <Outcome result={update.data} />}
          {link.key !== null && (
            <button type="button" className={link.refused ? "btn-primary" : "btn-secondary"} onClick={() => setReplacing(true)}>
              {t("garmin.replace")}
            </button>
          )}
          {(!link.refused || link.key === null) && (
            <button type="button" className="btn-secondary" disabled={update.isPending} onClick={() => update.mutate()}>
              {t(update.isPending ? "garmin.updating" : "garmin.update")}
            </button>
          )}
          {link.key !== null && (
            <button type="button" className="btn-secondary" onClick={() => remove.mutate()}>
              {t("garmin.disconnect")}
            </button>
          )}
        </>
      ) : (
        <KeyForm onDone={() => void connected()} onCancel={link ? () => setReplacing(false) : null} />
      )}
      {days && days.length > 0 && (
        <ConfirmButton className="btn-secondary border-danger text-danger" label={t("garmin.erase")} confirmLabel={t("garmin.confirmErase")} onConfirm={() => erase.mutate()} />
      )}
      {erase.isError && (
        <p role="alert" className="text-danger">
          {t("garmin.eraseFailed")}
        </p>
      )}
    </section>
  );
}

function State({ link }: { link: GarminLink }) {
  const { t, i18n } = useTranslation();
  if (link.refused)
    return (
      <p role="alert" className="text-danger">
        {t(link.key === null ? "garmin.serverRefused" : "garmin.result.refused")}
      </p>
    );
  const date = (iso: string) => new Intl.DateTimeFormat(i18n.language, { dateStyle: "long" }).format(new Date(`${iso}T12:00:00`));
  const today = localDate(new Date());
  return (
    <>
      <p className="text-muted">
        {link.paused
          ? t("garmin.paused")
          : link.done_at
          ? t("garmin.done", {
              at: new Intl.DateTimeFormat(i18n.language, { dateStyle: "medium", timeStyle: "short" }).format(new Date(link.done_at)),
            })
          : t("garmin.first")}
      </p>
      {link.key === null ? (
        <p className="text-muted">{t("garmin.serverKey")}</p>
      ) : !link.expires_on ? null : isDead(link, today) ? (
        <p className="text-danger">{t("garmin.expired")}</p>
      ) : (
        <p className={link.expires_on < addDays(today, WARN_DAYS) ? "text-danger" : "text-muted"}>{t("garmin.expires", { date: date(link.expires_on) })}</p>
      )}
    </>
  );
}

function Outcome({ result }: { result: Exclude<Refresh, "off"> }) {
  const { t } = useTranslation();
  return (
    <p role={result === "done" ? "status" : "alert"} className={result === "done" ? "font-semibold" : "text-danger"}>
      {t(`garmin.result.${result}`)}
    </p>
  );
}

function KeyForm({ onDone, onCancel }: { onDone: () => void; onCancel: (() => void) | null }) {
  const { t } = useTranslation();
  const online = useOnline();
  const [key, setKey] = useState("");
  const [lifetime, setLifetime] = useState(LIFETIMES[0]!);
  const attempt = useMutation({
    mutationFn: () => {
      const now = new Date();
      return connect(localDb, key.replace(/\s/g, ""), addDays(localDate(now), lifetime), now);
    },
    onSuccess: (result) => result === "done" && onDone(),
  });

  function submit(event: FormEvent) {
    event.preventDefault();
    attempt.mutate();
  }

  return (
    <form onSubmit={submit} className="panel flex flex-col gap-4 p-4" aria-label={t("garmin.connect")}>
      <ol className="flex list-decimal flex-col gap-1 pl-5">
        <li>
          <a href={KEY_PAGE} target="_blank" rel="noreferrer" className="text-accent underline">
            {t("garmin.step1")}
          </a>
        </li>
        <li>{t("garmin.step2")}</li>
        <li>{t("garmin.step3")}</li>
      </ol>
      <label className="flex flex-col gap-1 font-medium">
        {t("garmin.key")}
        <input className="field" type="password" autoComplete="off" value={key} onChange={(e) => setKey(e.target.value)} required minLength={8} />
      </label>
      <label className="flex flex-col gap-1 font-medium">
        {t("garmin.lifetime")}
        <select className="field" value={lifetime} onChange={(e) => setLifetime(Number(e.target.value))}>
          {LIFETIMES.map((n) => (
            <option key={n} value={n}>
              {t("garmin.days", { count: n })}
            </option>
          ))}
        </select>
      </label>
      <p className="text-muted">{t("garmin.privacy")}</p>
      {attempt.data && attempt.data !== "done" && attempt.data !== "off" && <Outcome result={attempt.data} />}
      {!online && <p className="text-muted">{t("garmin.offline")}</p>}
      <button type="submit" className="btn-primary" disabled={attempt.isPending || !online}>
        {t(attempt.isPending ? "garmin.connecting" : "garmin.connect")}
      </button>
      {onCancel && (
        <button type="button" className="btn-secondary" onClick={onCancel}>
          {t("settings.cancel")}
        </button>
      )}
    </form>
  );
}
