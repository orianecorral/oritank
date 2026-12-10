import { useTranslation } from "react-i18next";

/** A tab whose screens arrive in later issues. */
export function Placeholder({ titleKey }: { titleKey: string }) {
  const { t } = useTranslation();
  return (
    <section className="flex flex-col gap-2 pt-2">
      <h1 className="text-2xl font-bold">{t(titleKey)}</h1>
      <p className="text-muted">{t("placeholder.comingSoon")}</p>
    </section>
  );
}
