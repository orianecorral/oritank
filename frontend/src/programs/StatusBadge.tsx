import { useTranslation } from "react-i18next";
import type { SessionStatus } from "./logic";

const STATUS_STYLE: Record<SessionStatus, string> = {
  done: "border-text bg-text text-bg",
  modified: "border-accent text-accent",
  inProgress: "border-hot bg-hot-fill text-accent-text",
  missed: "border-danger text-danger",
  upcoming: "border-border text-muted",
  undated: "border-border text-muted",
};

export function StatusBadge({ status }: { status: SessionStatus }) {
  const { t } = useTranslation();
  return (
    <span className={`shrink-0 border px-2 py-0.5 text-xs font-semibold ${STATUS_STYLE[status]}`}>
      {t(`program.status.${status}`)}
    </span>
  );
}
