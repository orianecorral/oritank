import { useTranslation } from "react-i18next";
import { useMusicAccount, useMusicLink } from "./useMusic";

/** Settings: whether Spotify is linked on this phone, and the way to change it. */
export function MusicSetting() {
  const { t } = useTranslation();
  const link = useMusicLink();
  const { connect, disconnect } = useMusicAccount();
  if (!link) return null;
  return (
    <div className="flex flex-col gap-2 text-sm">
      <p className="flex flex-col gap-1">
        <span className="font-medium">{t("music.setting")}</span>
        <span className="text-muted">{t(`music.state.${link}`)}</span>
        {link === "off" && <span className="text-muted">{t("music.privacy")}</span>}
      </p>
      {link !== "on" && (
        <button type="button" className="btn-secondary" onClick={() => void connect("/settings")}>
          {t("music.connect")}
        </button>
      )}
      {link !== "off" && (
        <button type="button" className="btn-secondary" onClick={() => void disconnect()}>
          {t("music.disconnect")}
        </button>
      )}
    </div>
  );
}
