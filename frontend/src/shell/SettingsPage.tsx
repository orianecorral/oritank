import { useQuery, useQueryClient } from "@tanstack/react-query";
import { type FormEvent, useState } from "react";
import { useTranslation } from "react-i18next";
import { useNavigate } from "react-router";
import { api } from "../api/client";
import { type AthleteSettings, useSaveSettings, useSettings } from "../auth/settings";
import { LANGUAGES, setLanguage } from "../i18n";
import { storageStatus } from "../storage/persist";
import { forgetAccount } from "../auth/useMe";
import { localDb } from "../db/local";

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
        <p role="status" className="text-sm text-ok">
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
  const navigate = useNavigate();
  const queryClient = useQueryClient();
  const settings = useSettings();
  const storage = useQuery({ queryKey: ["storage-status"], queryFn: storageStatus });

  async function signOut() {
    await api.post("/auth/logout");
    await forgetAccount(localDb);
    queryClient.clear();
    navigate("/login", { replace: true });
  }

  return (
    <section className="flex flex-col gap-6 pt-2">
      <h1 className="text-2xl font-bold">{t("settings.title")}</h1>
      {settings.data ? (
        <SettingsForm initial={settings.data} />
      ) : (
        <p className="text-muted">{t("common.loading")}</p>
      )}
      <div className="flex flex-col gap-1 text-sm">
        <span className="font-medium">{t("settings.storage")}</span>
        <span className="text-muted">{t(STORAGE_KEYS[storage.data ?? "unknown"])}</span>
      </div>
      <button className="btn-secondary" type="button" onClick={() => void signOut()}>
        {t("settings.signOut")}
      </button>
    </section>
  );
}
