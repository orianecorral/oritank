import { useTranslation } from "react-i18next";
import { useDeviceValue } from "../gym/useDeviceValue";
import { VOICE_KEY, voiceSupported } from "./recogniser";

/** Settings: whether dictation is on for this phone, and the way to turn it off. */
export function VoiceSetting() {
  const { t } = useTranslation();
  const allowed = useDeviceValue(VOICE_KEY, false);
  if (!voiceSupported() || !allowed.ready) return null;
  return (
    <div className="flex flex-col gap-2 text-sm">
      <p className="flex flex-col gap-1">
        <span className="font-medium">{t("voice.setting")}</span>
        <span className="text-muted">{t(allowed.value ? "voice.settingOn" : "voice.settingOff")}</span>
      </p>
      {allowed.value && (
        <button type="button" className="btn-secondary" onClick={() => allowed.set(false)}>
          {t("voice.turnOff")}
        </button>
      )}
    </div>
  );
}
