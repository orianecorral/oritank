import { useMutation, useQueryClient } from "@tanstack/react-query";
import { type FormEvent, useState } from "react";
import { useTranslation } from "react-i18next";
import { Link, Navigate, useLocation, useNavigate } from "react-router";
import { ApiError, api } from "../api/client";
import { AuthPage } from "./AuthPage";
import { GuestStart } from "./GuestStart";
import { PasswordField } from "./PasswordField";
import { ME_KEY, useMe } from "./useMe";

function errorKey(error: unknown): string {
  if (error instanceof ApiError && error.status === 401) return "login.invalid";
  if (error instanceof ApiError && error.status === 429) return "login.tooMany";
  return "login.failed";
}

export function LoginPage() {
  const { t } = useTranslation();
  const navigate = useNavigate();
  const queryClient = useQueryClient();
  const me = useMe();
  const state = useLocation().state as { passwordChanged?: boolean; accountDeleted?: boolean } | null;
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const login = useMutation({
    mutationFn: () => api.post("/auth/login", { email, password }),
    onSuccess: async () => {
      await queryClient.invalidateQueries({ queryKey: ME_KEY });
      navigate("/workout", { replace: true });
    },
  });

  if (me.data) return <Navigate to="/workout" replace />;

  function submit(event: FormEvent) {
    event.preventDefault();
    login.mutate();
  }

  return (
    <AuthPage title={t("login.title")}>
      {(state?.passwordChanged || state?.accountDeleted) && (
        <p role="status" className="text-sm font-semibold">
          {t(state.accountDeleted ? "account.deleted" : "password.resetDone")}
        </p>
      )}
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
        <PasswordField label={t("login.password")} value={password} onChange={setPassword} autoComplete="current-password" />
        {login.isError && (
          <p role="alert" className="text-sm text-danger">
            {t(errorKey(login.error))}
          </p>
        )}
        <button className="btn-primary" type="submit" disabled={login.isPending}>
          {login.isPending ? t("login.submitting") : t("login.submit")}
        </button>
      </form>
      <Link to="/forgot-password" state={{ email }} className="text-sm text-accent underline">
        {t("password.forgot")}
      </Link>
      <GuestStart />
      <Link to="/privacy" className="text-sm text-muted underline">
        {t("privacy.link")}
      </Link>
    </AuthPage>
  );
}
