import { useTranslation } from "react-i18next";
import { useDriveSignIn } from "./hooks";

/** Import page: pick the file in Google Drive instead, and follow it from then on. */
export function DriveImport() {
  const { t } = useTranslation();
  const signIn = useDriveSignIn();
  if (!signIn) return null;
  return (
    <div className="flex flex-col gap-2">
      <button type="button" className="btn-secondary" disabled={!signIn.online} onClick={() => void signIn.start(null)}>
        {t("drive.pick")}
      </button>
      <p className="text-sm text-muted">{t("drive.pickHint")}</p>
      <p className="text-sm text-muted">{t("drive.privacy")}</p>
    </div>
  );
}
