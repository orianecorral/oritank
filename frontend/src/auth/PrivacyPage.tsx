import { useState } from "react";
import { useTranslation } from "react-i18next";
import { Link } from "react-router";
import { LANGUAGES } from "../i18n";
import { AuthPage } from "./AuthPage";

const SECTIONS = ["stored", "where", "drive", "watch", "cycle", "others", "sharing", "control", "contact"] as const;

/** The text with its web addresses made into links. */
function linked(text: string) {
  return text.split(/(https:\/\/\S+)/).map((part, i) =>
    i % 2 === 1 ? (
      <a key={i} href={part} target="_blank" rel="noreferrer" className="break-all text-accent underline">
        {part}
      </a>
    ) : (
      part
    ),
  );
}

/** Public: Google links to it before anybody signs in, so it needs no account and changes no setting. */
export function PrivacyPage() {
  const { i18n } = useTranslation();
  const [language, setLanguage] = useState(i18n.language);
  const t = i18n.getFixedT(language);
  return (
    <AuthPage title={t("privacy.title")}>
      <div lang={language} className="flex flex-col gap-6">
        <div className="flex gap-2">
          {LANGUAGES.map((code) => (
            <button
              key={code}
              type="button"
              lang={code}
              className="btn-secondary flex-1"
              aria-pressed={code === language}
              onClick={() => setLanguage(code)}
            >
              {t(`languages.${code}`)}
            </button>
          ))}
        </div>
        <p>{t("privacy.intro")}</p>
        {SECTIONS.map((section) => (
          <section key={section} className="flex flex-col gap-2">
            <h2 className="font-semibold">{t(`privacy.${section}.title`)}</h2>
            <p className="whitespace-pre-line text-sm text-muted">{linked(t(`privacy.${section}.body`))}</p>
          </section>
        ))}
        <p className="text-sm text-muted">{t("privacy.updated")}</p>
        <Link to="/" className="btn-secondary">
          {t("privacy.open")}
        </Link>
      </div>
    </AuthPage>
  );
}
