import { useQuery } from "@tanstack/react-query";
import { type FormEvent, useState } from "react";
import { useTranslation } from "react-i18next";
import { Link } from "react-router";
import { type AthleteSettings, useSaveSettings, useSettings } from "../auth/settings";
import { LANGUAGES, setLanguage } from "../i18n";
import { storageStatus } from "../storage/persist";
import { ChangePassword } from "../auth/ChangePassword";
import { DeleteAccount } from "../auth/DeleteAccount";
import { Invitations } from "../auth/Invitations";
import { isGuest, useMe } from "../auth/useMe";
import { useSignOut } from "../auth/useSignOut";
import { localDb } from "../db/local";
import { CycleSetting } from "../cycle/CycleSetting";
import { ShellSetting } from "../banner/ShellSetting";
import { ExportButton } from "../exports/ExportButton";
import { GarminSetting } from "../health/GarminSetting";
import { MusicSetting } from "../music/MusicSetting";
import { VoiceSetting } from "../voice/VoiceSetting";
import { tourPath } from "../tour/steps";
import { outboxStatus } from "../sync/outbox";
import { syncNow } from "../sync/sync";
import { Guard } from "./Guard";

const STORAGE_KEYS = {
  persisted: "settings.storagePersisted",
  "not-persisted": "settings.storageNotPersisted",
  unknown: "settings.storageUnknown",
} as const;

function SettingsForm({ initial }: { initial: AthleteSettings }) {
  const { t } = useTranslation();
  const save = useSaveSettings();
  const [language, setLang] = useState(initial.language);
  const [timezone, setTimezone] = useState(initial.timezone);

  function submit(event: FormEvent) {
    event.preventDefault();
    save.mutate({ language, timezone }, { onSuccess: (saved) => setLanguage(saved.language) });
  }

  return (
    <form onSubmit={submit} className="flex flex-col gap-4">
      <label className="flex flex-col gap-1 text-sm font-medium">
        {t("settings.language")}
        <select className="field" value={language} onChange={(e) => setLang(e.target.value)}>
          {LANGUAGES.map((code) => (
            <option key={code} value={code}>
              {t(`languages.${code}`)}
            </option>
          ))}
        </select>
      </label>
      <label className="flex flex-col gap-1 text-sm font-medium">
        {t("settings.timezone")}
        <input className="field" value={timezone} onChange={(e) => setTimezone(e.target.value)} />
      </label>
      <p className="flex flex-col gap-1 text-sm font-medium">
        {t("settings.units")}
        <span className="text-muted">{t(`units.${initial.units}`)}</span>
      </p>
      {save.isSuccess && (
        <p role="status" className="text-sm font-semibold text-text">
          {t("settings.saved")}
        </p>
      )}
      {save.isError && (
        <p role="alert" className="text-sm text-danger">
          {t("settings.saveFailed")}
        </p>
      )}
      <button className="btn-primary" type="submit" disabled={save.isPending}>
        {t("settings.save")}
      </button>
    </form>
  );
}

export function SettingsPage() {
  const { t } = useTranslation();
  const settings = useSettings();
  const me = useMe();
  const guest = isGuest(me.data);
  const signOut = useSignOut();
  const storage = useQuery({ queryKey: ["storage-status"], queryFn: storageStatus });

  /** Rows the server has not confirmed; set when signing out would erase them. */
  const [unsynced, setUnsynced] = useState(0);

  async function requestSignOut() {
    if (guest) return signOut(); // everything is erased anyway
    // Try to send them first; ask only if some are still waiting.
    if ((await outboxStatus(localDb)).count > 0) await syncNow(localDb);
    const { count } = await outboxStatus(localDb);
    if (count > 0) setUnsynced(count);
    else await signOut();
  }

  return (
    <section className="flex flex-col gap-6 pt-2">
      <h1 className="title">{t("settings.title")}</h1>
      {settings.data ? (
        <SettingsForm initial={settings.data} />
      ) : settings.isError || settings.isPaused ? (
        <div className="flex flex-col gap-3 text-sm">
          <p className="text-muted">{t("settings.unavailable")}</p>
          {settings.isError && (
            <button type="button" className="btn-secondary" onClick={() => void settings.refetch()}>
              {t("settings.retry")}
            </button>
          )}
        </div>
      ) : (
        <p className="text-muted">{t("common.loading")}</p>
      )}
      <Link to={tourPath(0)} className="btn-secondary">
        {t("tour.replay")}
      </Link>
      {!guest && <ChangePassword email={me.data?.email ?? ""} />}
      {me.data?.can_invite && (
        <Guard part={t("invite.title")}>
          <Invitations />
        </Guard>
      )}
      <div className="flex flex-col gap-2">
        <ExportButton path="/exports/training" fallbackName="oritank-journal.xlsx" label={t("settings.export")} />
        <p className="text-sm text-muted">{t("settings.exportHint")}</p>
      </div>
      <Guard part={t("banner.title")}>
        <ShellSetting />
      </Guard>
      <Guard part={t("voice.setting")}>
        <VoiceSetting />
      </Guard>
      <Guard part={t("music.setting")}>
        <MusicSetting />
      </Guard>
      {me.data?.can_invite && (
        <Guard part={t("garmin.title")}>
          <GarminSetting />
        </Guard>
      )}
      <Guard part={t("cycle.title")}>
        <CycleSetting />
      </Guard>
      <div className="flex flex-col gap-1 text-sm">
        <span className="font-medium">{t("settings.storage")}</span>
        <span className="text-muted">{t(STORAGE_KEYS[storage.data ?? "unknown"])}</span>
      </div>
      <Link to="/privacy" className="text-sm text-accent underline">
        {t("privacy.link")}
      </Link>
      {unsynced > 0 ? (
        <div role="alert" className="flex flex-col gap-3 rounded-lg border border-danger p-3">
          <p className="text-sm">{t("settings.unsynced", { count: unsynced })}</p>
          <button className="btn-secondary border-danger text-danger" type="button" onClick={() => void signOut()}>
            {t("settings.signOutAnyway")}
          </button>
          <button className="btn-secondary" type="button" onClick={() => setUnsynced(0)}>
            {t("settings.cancel")}
          </button>
        </div>
      ) : (
        <button className="btn-secondary" type="button" onClick={() => void requestSignOut()}>
          {t(guest ? "guest.leave" : "settings.signOut")}
        </button>
      )}
      {!guest && me.data?.can_invite === false && <DeleteAccount email={me.data.email} />}
    </section>
  );
}
