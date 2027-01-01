import { useTranslation } from "react-i18next";
import { Link } from "react-router";
import { RowArrow } from "../shell/PageTitle";
import { useDriveLink, useRevision } from "./hooks";
import { ahead } from "./link";

/** On the Workout and Program tabs: the Program's file changed, or can no longer be read. */
export function DriveNews({ programId }: { programId: string }) {
  const { t } = useTranslation();
  const link = useDriveLink();
  const found = useRevision(programId).data;
  const count = found ? ahead(found).length : 0;
  if (link?.program_id !== programId) return null;
  const lost = link.problem === "drive_expired" || link.problem === "drive_missing";
  if (count === 0 && !lost) return null;
  return (
    <Link
      to={count > 0 ? `/program/${programId}/update` : `/program/${programId}/edit`}
      className="panel flex items-center justify-between gap-3 border-l-4 border-l-hot p-4"
    >
      <span className="min-w-0">
        <span className="block font-semibold">{t(count > 0 ? "drive.news" : "drive.lost")}</span>
        <span className="block text-sm text-muted">{count > 0 ? t("drive.newsCount", { count }) : t(`drive.problem.${link.problem!}`)}</span>
      </span>
      <RowArrow />
    </Link>
  );
}
