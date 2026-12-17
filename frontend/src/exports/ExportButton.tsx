import { useState } from "react";
import { useTranslation } from "react-i18next";
import { downloadExport, type ExportOutcome } from "./download";

type Props = {
  /** The route under /api that builds the file. */
  path: string;
  /** The name to save under when the server suggests none. */
  fallbackName: string;
  label: string;
};

/** A download button for a server-built .xlsx: it syncs first, and says why when it cannot. */
export function ExportButton({ path, fallbackName, label }: Props) {
  const { t } = useTranslation();
  const [state, setState] = useState<"idle" | "working" | ExportOutcome>("idle");

  async function run() {
    setState("working");
    setState(await downloadExport(path, fallbackName));
  }

  const problem = state === "offline" || state === "failed" || state === "signed-out" ? state : null;
  return (
    <div className="flex flex-col gap-1">
      <button type="button" className="btn-secondary" disabled={state === "working"} onClick={() => void run()}>
        {state === "working" ? t("export.working") : label}
      </button>
      {problem && (
        <p role="alert" className="text-sm text-danger">
          {t(`export.${problem}`)}
        </p>
      )}
    </div>
  );
}
