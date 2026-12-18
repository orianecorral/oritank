import { useMutation } from "@tanstack/react-query";
import { type FormEvent, useState } from "react";
import { useTranslation } from "react-i18next";
import { api } from "../api/client";
import { MIN_PASSWORD_LENGTH, PasswordField } from "./PasswordField";
import { passwordErrorKey } from "./passwordErrors";

/** Settings: a new password, proven with the current one. Other devices are signed out. */
export function ChangePassword({ email }: { email: string }) {
  const { t } = useTranslation();
  const [open, setOpen] = useState(false);
  const [current, setCurrent] = useState("");
  const [password, setPassword] = useState("");
  const change = useMutation({
    mutationFn: () => api.post("/auth/password", { current_password: current, password }),
    onSuccess: () => {
      setOpen(false);
      setCurrent("");
      setPassword("");
    },
  });

  function submit(event: FormEvent) {
    event.preventDefault();
    change.mutate();
  }

  if (!open) {
    return (
      <div className="flex flex-col gap-2">
        <button className="btn-secondary" type="button" onClick={() => setOpen(true)}>
          {t("password.change")}
        </button>
        {change.isSuccess && (
          <p role="status" className="text-sm font-semibold">
            {t("password.changed")}
          </p>
        )}
      </div>
    );
  }
  return (
    <form onSubmit={submit} className="panel unfold flex flex-col gap-4 p-4" aria-label={t("password.change")}>
      {/* Tells the password manager which entry to update. */}
      <input type="hidden" name="username" autoComplete="username" value={email} readOnly />
      <PasswordField label={t("password.current")} value={current} onChange={setCurrent} autoComplete="current-password" />
      <PasswordField
        label={t("password.new")}
        value={password}
        onChange={setPassword}
        autoComplete="new-password"
        hint={t("password.rule", { count: MIN_PASSWORD_LENGTH })}
      />
      {change.isError && (
        <p role="alert" className="text-sm text-danger">
          {t(passwordErrorKey(change.error))}
        </p>
      )}
      <button className="btn-primary" type="submit" disabled={change.isPending}>
        {t("password.save")}
      </button>
      <button className="btn-secondary" type="button" onClick={() => setOpen(false)}>
        {t("settings.cancel")}
      </button>
    </form>
  );
}
