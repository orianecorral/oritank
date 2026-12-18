import type { ReactNode } from "react";
import { useTranslation } from "react-i18next";
import { PageTitle } from "../shell/PageTitle";

/** The frame of every signed-out page: the poster title, then one form. */
export function AuthPage({ title, children }: { title: string; children: ReactNode }) {
  const { t } = useTranslation();
  return (
    <main className="mx-auto flex min-h-dvh max-w-sm flex-col justify-center gap-6 px-4 py-6">
      <PageTitle as="p">{t("app.name")}</PageTitle>
      <h1 className="lift-name">{title}</h1>
      {children}
    </main>
  );
}
