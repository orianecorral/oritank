import { useMutation, useQueryClient } from "@tanstack/react-query";
import { type FormEvent, useState } from "react";
import { useTranslation } from "react-i18next";
import { Link, useLocation, useNavigate } from "react-router";
import { api } from "../api/client";
import { AuthPage } from "./AuthPage";
import { MIN_PASSWORD_LENGTH, PasswordField } from "./PasswordField";
import { passwordErrorKey } from "./passwordErrors";
import { ME_KEY } from "./useMe";

/** Opened from the reset e-mail; the link carries its token after the #. */
export function ResetPasswordPage() {
  const { t } = useTranslation();
  const navigate = useNavigate();
  const queryClient = useQueryClient();
  const token = useLocation().hash.slice(1);
  const [password, setPassword] = useState("");
  const reset = useMutation({
    mutationFn: () => api.post("/auth/reset-password", { token, password }),
    onSuccess: async () => {
      // The server signed every device out, this one included.
      await queryClient.invalidateQueries({ queryKey: ME_KEY });
      navigate("/login", { replace: true, state: { passwordChanged: true } });
    },
  });
  const error = token ? reset.isError && passwordErrorKey(reset.error) : "password.errors.invalid_link";

  function submit(event: FormEvent) {
    event.preventDefault();
    reset.mutate();
  }

  return (
    <AuthPage title={t("password.resetTitle")}>
      {token && (
        <form onSubmit={submit} className="flex flex-col gap-4">
          <PasswordField
            label={t("password.new")}
            value={password}
            onChange={setPassword}
            autoComplete="new-password"
            hint={t("password.rule", { count: MIN_PASSWORD_LENGTH })}
          />
          <button className="btn-primary" type="submit" disabled={reset.isPending}>
            {t("password.save")}
          </button>
        </form>
      )}
      {error && (
        <p role="alert" className="text-sm text-danger">
          {t(error)}
        </p>
      )}
      <Link to={error === "password.errors.invalid_link" ? "/forgot-password" : "/login"} className="text-sm text-accent underline">
        {error === "password.errors.invalid_link" ? t("password.askAgain") : t("password.back")}
      </Link>
    </AuthPage>
  );
}
