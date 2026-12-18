import { useMutation } from "@tanstack/react-query";
import { type FormEvent, useState } from "react";
import { useTranslation } from "react-i18next";
import { Link, useLocation } from "react-router";
import { api } from "../api/client";
import { AuthPage } from "./AuthPage";
import { passwordErrorKey } from "./passwordErrors";

export function ForgotPasswordPage() {
  const { t } = useTranslation();
  const typed = (useLocation().state as { email?: string } | null)?.email ?? "";
  const [email, setEmail] = useState(typed);
  const ask = useMutation({ mutationFn: () => api.post("/auth/forgot-password", { email }) });

  function submit(event: FormEvent) {
    event.preventDefault();
    ask.mutate();
  }

  return (
    <AuthPage title={t("password.forgotTitle")}>
      {ask.isSuccess ? (
        <p role="status">{t("password.sent", { email })}</p>
      ) : (
        <form onSubmit={submit} className="flex flex-col gap-4">
          <p className="text-sm text-muted">{t("password.forgotHint")}</p>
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
          {ask.isError && (
            <p role="alert" className="text-sm text-danger">
              {t(passwordErrorKey(ask.error))}
            </p>
          )}
          <button className="btn-primary" type="submit" disabled={ask.isPending}>
            {ask.isPending ? t("password.sending") : t("password.send")}
          </button>
        </form>
      )}
      <Link to="/login" className="text-sm text-accent underline">
        {t("password.back")}
      </Link>
    </AuthPage>
  );
}
