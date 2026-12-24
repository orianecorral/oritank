import { useTranslation } from "react-i18next";
import { SHELL_FILE, SHELL_VERSION } from "./shell";
import { useShellVersion } from "./useShellVersion";

/** Settings: the way to the Android app and to its next version. Not shown on other systems. */
export function ShellSetting() {
  const { t } = useTranslation();
  const version = useShellVersion();
  if (version === null && !/Android/i.test(navigator.userAgent)) return null;
  const outdated = version !== null && version < SHELL_VERSION;
  return (
    <section aria-labelledby="shell-title" className="flex flex-col gap-3 text-sm">
      <div className="flex flex-col gap-1">
        <h2 id="shell-title" className="font-medium">
          {t("banner.title")}
        </h2>
        <p className="text-muted">{t(version === null ? "banner.pitch" : outdated ? "banner.outdated" : "banner.installed")}</p>
      </div>
      {(version === null || outdated) && (
        <>
          <a href={SHELL_FILE} className="btn-secondary">
            {t(outdated ? "banner.update" : "banner.download")}
          </a>
          <p className="text-muted">{t("banner.how")}</p>
        </>
      )}
    </section>
  );
}
