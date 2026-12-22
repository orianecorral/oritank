import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { type FormEvent, useState } from "react";
import { useTranslation } from "react-i18next";
import { Link, useLocation, useNavigate } from "react-router";
import { api } from "../api/client";
import { localDb } from "../db/local";
import { phoneSettings, refusal } from "./accountErrors";
import { AuthPage } from "./AuthPage";
import { MIN_PASSWORD_LENGTH, PasswordField } from "./PasswordField";
import { keptChanges, ME_KEY, useMe } from "./useMe";

const CODES = ["invalid_link", "email_taken", "invalid_email", "weak_password"] as const;

/** Opened from an invitation; the link carries its token after the #. */
export function JoinPage() {
  const { t, i18n } = useTranslation();
  const navigate = useNavigate();
  const queryClient = useQueryClient();
  const me = useMe();
  const token = useLocation().hash.slice(1);
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const kept = useQuery({ queryKey: ["kept-changes"], queryFn: () => keptChanges(localDb), networkMode: "always", gcTime: 0 });
  const check = useQuery({
    queryKey: ["invitation", token],
    queryFn: async () => {
      await api.post("/invitations/check", { token });
      return true;
    },
    enabled: token !== "",
    networkMode: "always",
    retry: false,
    refetchOnWindowFocus: false,
  });
  const join = useMutation({
    mutationFn: async () => {
      await api.post("/invitations/join", { token, email, password, ...phoneSettings(i18n.language) });
      await queryClient.invalidateQueries({ queryKey: ME_KEY });
      navigate("/workout", { replace: true });
    },
  });

  // While joining, the new Account shows up here just before the app opens.
  if (me.data && !join.isPending && !join.isSuccess) {
    return (
      <AuthPage title={t("join.title")}>
        <p>{t("join.signedIn")}</p>
        <Link to="/workout" className="btn-primary text-center">
          {t("join.open")}
        </Link>
      </AuthPage>
    );
  }

  const checkError = token ? check.isError && refusal(check.error, CODES) : "invalid_link";
  const error = checkError || (join.isError && refusal(join.error, CODES));

  function submit(event: FormEvent) {
    event.preventDefault();
    join.mutate();
  }

  return (
    <AuthPage title={t("join.title")}>
      {(kept.data ?? 0) > 0 ? (
        <p role="alert" className="text-sm text-danger">
          {t("guest.kept")}
        </p>
      ) : (
        <>
          {token && check.isPending && <p className="text-muted">{t("join.checking")}</p>}
          {check.isSuccess && (
            <form onSubmit={submit} className="flex flex-col gap-4">
              <label className="flex flex-col gap-1 text-sm font-medium">
                {t("login.email")}
                <input
                  className="field"
                  type="email"
                  autoComplete="username"
                  required
                  value={email}
                  onChange={(e) => setEmail(e.target.value)}
                />
              </label>
              <PasswordField
                label={t("login.password")}
                value={password}
                onChange={setPassword}
                autoComplete="new-password"
                hint={t("password.rule", { count: MIN_PASSWORD_LENGTH })}
              />
              <p className="text-sm text-muted">{t("join.privacy")}</p>
              <button className="btn-primary" type="submit" disabled={join.isPending}>
                {join.isPending ? t("join.submitting") : t("join.submit")}
              </button>
            </form>
          )}
          {error && (
            <p role="alert" className="text-sm text-danger">
              {t(`join.errors.${error}`)}
            </p>
          )}
          {checkError === "failed" && (
            <button className="btn-secondary" type="button" onClick={() => void check.refetch()}>
              {t("join.retry")}
            </button>
          )}
        </>
      )}
      <Link to="/login" className="text-sm text-accent underline">
        {t("password.back")}
      </Link>
    </AuthPage>
  );
}
