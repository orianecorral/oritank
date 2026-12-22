import { useQueryClient } from "@tanstack/react-query";
import { useEffect, useState } from "react";
import { useTranslation } from "react-i18next";
import { Link, useLocation, useNavigate } from "react-router";
import { localDb } from "../db/local";
import { type SignInResult, finishSignIn } from "./session";

/** A code works once, and React may run an effect twice. */
let last: { search: string; result: Promise<SignInResult> } | null = null;
function finishOnce(search: string): Promise<SignInResult> {
  if (last?.search !== search) last = { search, result: finishSignIn(localDb, new URLSearchParams(search)) };
  return last.result;
}

/** Where Spotify sends the browser back. It leaves by itself, for the screen the Athlete came from. */
export function MusicCallback() {
  const { t } = useTranslation();
  const { search } = useLocation();
  const navigate = useNavigate();
  const queryClient = useQueryClient();
  const [failed, setFailed] = useState<SignInResult | null>(null);
  useEffect(() => {
    let alive = true;
    void finishOnce(search).then(async (result) => {
      if (!alive) return;
      if (!result.ok) return setFailed(result);
      await queryClient.invalidateQueries({ queryKey: ["spotify"] });
      navigate(result.returnTo, { replace: true });
    });
    return () => {
      alive = false;
    };
  }, [search, navigate, queryClient]);

  if (!failed) return <p className="p-6 text-muted">{t("music.connecting")}</p>;
  const why = { refused: "music.refused", offline: "music.connectOffline" } as const;
  return (
    <main className="mx-auto flex max-w-xl flex-col gap-4 p-6">
      <h1 className="title">{t("music.title")}</h1>
      <p role="alert">{t(why[failed.problem as keyof typeof why] ?? "music.connectFailed")}</p>
      <Link to={failed.returnTo} replace className="btn-primary">
        {t("music.back")}
      </Link>
    </main>
  );
}
