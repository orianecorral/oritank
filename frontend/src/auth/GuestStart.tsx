import { useMutation, useQueryClient } from "@tanstack/react-query";
import { useTranslation } from "react-i18next";
import { useNavigate } from "react-router";
import { api } from "../api/client";
import { localDb } from "../db/local";
import { phoneSettings, refusal } from "./accountErrors";
import { keptChanges, ME_KEY } from "./useMe";

/** On the login page: open the app at once, on invented training that is erased a day later. */
export function GuestStart() {
  const { t, i18n } = useTranslation();
  const navigate = useNavigate();
  const queryClient = useQueryClient();
  const start = useMutation({
    mutationFn: async () => {
      if ((await keptChanges(localDb)) > 0) return "kept" as const;
      await api.post("/auth/guest", phoneSettings(i18n.language));
      await queryClient.invalidateQueries({ queryKey: ME_KEY });
      navigate("/workout", { replace: true });
      return "started" as const;
    },
  });
  return (
    <section className="flex flex-col gap-2 border-t border-border pt-6">
      <button className="btn-secondary" type="button" disabled={start.isPending} onClick={() => start.mutate()}>
        {start.isPending ? t("guest.starting") : t("guest.try")}
      </button>
      <p className="text-sm text-muted">{t("guest.hint")}</p>
      {(start.isError || start.data === "kept") && (
        <p role="alert" className="text-sm text-danger">
          {start.isError ? t(`guest.errors.${refusal(start.error, ["guests_full"])}`) : t("guest.kept")}
        </p>
      )}
    </section>
  );
}
