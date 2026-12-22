import { useMutation } from "@tanstack/react-query";
import { useTranslation } from "react-i18next";
import { ConfirmButton } from "../workouts/ConfirmButton";
import { useMe } from "./useMe";
import { useSignOut } from "./useSignOut";

/** "demain à 14:32": when a guest's Account ends, seen from now. */
export function endText(end: Date, now: Date, language: string): { day: string; time: string } {
  const midnight = (d: Date) => new Date(d.getFullYear(), d.getMonth(), d.getDate()).getTime();
  const days = Math.max(0, Math.round((midnight(end) - midnight(now)) / 86_400_000));
  return {
    day: new Intl.RelativeTimeFormat(language, { numeric: "auto" }).format(days, "day"),
    time: end.toLocaleTimeString(language, { hour: "2-digit", minute: "2-digit" }),
  };
}

/** Above every page of a guest: this is a demo, when it ends, and the way out. */
export function GuestBanner() {
  const { t, i18n } = useTranslation();
  const me = useMe();
  const signOut = useSignOut();
  const leave = useMutation({ mutationFn: signOut });
  const end = me.data?.guest_expires_at;
  if (!end) return null;
  return (
    <aside aria-label={t("guest.label")} className="mx-4 mb-2 flex items-center justify-between gap-3 border-l-4 border-hot bg-surface py-1 pr-1 pl-3 text-sm">
      <p>{leave.isError ? t("guest.leaveFailed") : t("guest.banner", endText(new Date(end), new Date(), i18n.language))}</p>
      <ConfirmButton
        className="min-h-11 shrink-0 px-3 font-semibold"
        label={t("guest.leaveShort")}
        confirmLabel={t("guest.confirmLeave")}
        onConfirm={() => leave.mutate()}
      />
    </aside>
  );
}
