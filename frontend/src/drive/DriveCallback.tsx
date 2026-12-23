import { useQueryClient } from "@tanstack/react-query";
import { useEffect, useState } from "react";
import { useTranslation } from "react-i18next";
import { Link, useLocation, useNavigate } from "react-router";
import { localDb } from "../db/local";
import { DRIVE_QUERY } from "./hooks";
import { type SignInResult, finishSignIn } from "./link";

/** A code works once, and React may run an effect twice. */
let last: { search: string; result: Promise<SignInResult> } | null = null;
function finishOnce(search: string): Promise<SignInResult> {
  if (last?.search !== search) last = { search, result: finishSignIn(localDb, new URLSearchParams(search)) };
  return last.result;
}

/** Where Google sends the browser back, with the picked file. It leaves by itself. */
export function DriveCallback() {
  const { t } = useTranslation();
  const { search } = useLocation();
  const navigate = useNavigate();
  const queryClient = useQueryClient();
  const [failed, setFailed] = useState<SignInResult | null>(null);
  useEffect(() => {
    let alive = true;
    void finishOnce(search).then(async (result) => {
      if (!alive) return;
      if (result.problem) return setFailed(result);
      await queryClient.invalidateQueries({ queryKey: DRIVE_QUERY });
      navigate(result.goTo, { replace: true });
    });
    return () => {
      alive = false;
    };
  }, [search, navigate, queryClient]);

  if (!failed) return <p className="p-6 text-muted">{t("drive.reading")}</p>;
  return (
    <main className="mx-auto flex max-w-xl flex-col gap-4 p-6">
      <h1 className="title">{t("drive.title")}</h1>
      <p role="alert">{t(`drive.problem.${failed.problem!}`)}</p>
      <Link to={failed.goTo} replace className="btn-primary">
        {t("drive.back")}
      </Link>
    </main>
  );
}
