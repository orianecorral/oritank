import { useMutation, useQueryClient } from "@tanstack/react-query";
import { useTranslation } from "react-i18next";
import { Link } from "react-router";
import { localDb } from "../db/local";
import type { Program } from "../programs/types";
import { ConfirmButton } from "../workouts/ConfirmButton";
import { DRIVE_QUERY, useDriveCheck, useDriveLink, useDriveSignIn, useRevision } from "./hooks";
import { disconnect } from "./link";

/** In the Program editor: the Google Drive file this Program follows. */
export function DriveSetting({ program }: { program: Program }) {
  const { t, i18n } = useTranslation();
  const queryClient = useQueryClient();
  const link = useDriveLink();
  const signIn = useDriveSignIn();
  const count = useRevision(program.id).data?.revision.changes.length ?? 0;
  const look = useMutation({ mutationFn: useDriveCheck(), networkMode: "always" });
  const stop = useMutation({
    mutationFn: () => disconnect(localDb),
    networkMode: "always",
    onSettled: () => queryClient.invalidateQueries({ queryKey: DRIVE_QUERY }),
  });
  const mine = link?.program_id === program.id;
  if (link === undefined || (!mine && !signIn)) return null;
  const again = mine && (link.problem === "drive_expired" || link.problem === "drive_missing");

  return (
    <section aria-labelledby="drive-title" className="panel flex flex-col gap-3 p-4">
      <h2 id="drive-title" className="font-semibold">
        {t("drive.title")}
      </h2>
      {!mine && <p className="text-sm text-muted">{t(link?.program_id ? "drive.elsewhere" : "drive.pitch")}</p>}
      {mine && (
        <div className="flex flex-col gap-1 text-sm">
          <p className="font-medium break-words">{link.file.name}</p>
          {link.checked_at && (
            <p className="text-muted">
              {t("drive.checked", {
                at: new Intl.DateTimeFormat(i18n.language, { dateStyle: "medium", timeStyle: "short" }).format(new Date(link.checked_at)),
              })}
            </p>
          )}
          {link.problem && (
            <p role="alert" className="text-danger">
              {t(`drive.problem.${link.problem}`)}
            </p>
          )}
          {!link.problem && count === 0 && look.isSuccess && <p role="status">{t("drive.upToDate")}</p>}
        </div>
      )}
      {mine && count > 0 && (
        <Link to={`/program/${program.id}/update`} className="btn-primary">
          {t("drive.see", { count })}
        </Link>
      )}
      {mine && (
        <button type="button" className="btn-secondary" disabled={look.isPending} onClick={() => look.mutate()}>
          {t(look.isPending ? "drive.checking" : "drive.check")}
        </button>
      )}
      {(!mine || again) && signIn && (
        <>
          <button type="button" className={again ? "btn-primary" : "btn-secondary"} disabled={!signIn.online} onClick={() => void signIn.start(program.id)}>
            {t(mine ? "drive.reconnect" : "drive.follow")}
          </button>
          <p className="text-sm text-muted">{t("drive.privacy")}</p>
        </>
      )}
      {mine && <ConfirmButton className="btn-secondary" label={t("drive.stop")} confirmLabel={t("drive.confirmStop")} onConfirm={() => stop.mutate()} />}
    </section>
  );
}
