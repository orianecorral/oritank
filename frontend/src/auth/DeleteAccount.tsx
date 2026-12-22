import { useMutation, useQueryClient } from "@tanstack/react-query";
import { type FormEvent, useState } from "react";
import { useTranslation } from "react-i18next";
import { useNavigate } from "react-router";
import { ApiError, api } from "../api/client";
import { localDb } from "../db/local";
import { refusal } from "./accountErrors";
import { PasswordField } from "./PasswordField";
import { forgetAccount } from "./useMe";

const CODES = ["wrong_password", "try_later"] as const;

/** Settings: erase the Account and everything in it, proven with the password. */
export function DeleteAccount({ email }: { email: string }) {
  const { t } = useTranslation();
  const navigate = useNavigate();
  const queryClient = useQueryClient();
  const [open, setOpen] = useState(false);
  const [password, setPassword] = useState("");
  const erase = useMutation({
    mutationFn: async () => {
      await api.post("/auth/delete-account", { password });
      await forgetAccount(localDb);
      queryClient.clear();
      navigate("/login", { replace: true, state: { accountDeleted: true } });
    },
  });

  function submit(event: FormEvent) {
    event.preventDefault();
    erase.mutate();
  }

  if (!open) {
    return (
      <button className="min-h-11 text-sm text-danger underline" type="button" onClick={() => setOpen(true)}>
        {t("account.delete")}
      </button>
    );
  }
  return (
    <form onSubmit={submit} className="unfold flex flex-col gap-4 border border-danger p-4" aria-label={t("account.delete")}>
      <input type="hidden" name="username" autoComplete="username" value={email} readOnly />
      <p className="text-sm">{t("account.warning")}</p>
      <PasswordField label={t("password.current")} value={password} onChange={setPassword} autoComplete="current-password" />
      {erase.isError && (
        <p role="alert" className="text-sm text-danger">
          {erase.error instanceof ApiError && erase.error.status === 429
            ? t("login.tooMany")
            : t(`account.errors.${refusal(erase.error, CODES)}`)}
        </p>
      )}
      <button className="btn-secondary border-danger text-danger" type="submit" disabled={erase.isPending}>
        {t("account.confirm")}
      </button>
      <button className="btn-secondary" type="button" onClick={() => setOpen(false)}>
        {t("settings.cancel")}
      </button>
    </form>
  );
}
