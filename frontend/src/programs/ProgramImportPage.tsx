import { useMutation, useQueryClient } from "@tanstack/react-query";
import { useState } from "react";
import { useTranslation } from "react-i18next";
import { Link, useNavigate } from "react-router";
import { ApiError } from "../api/client";
import { MatchReview, type Resolutions } from "../catalog/MatchReview";
import { updateExercise } from "../catalog/personal";
import { syncCatalog } from "../catalog/sync";
import { useCatalog } from "../catalog/useCatalog";
import { localDb } from "../db/local";
import { useProgramWrite } from "./hooks";
import { type ImportDraft, type ImportIssue, type IssueCode, type RefusalCode, XLSX_TYPE, tagsToAdd, uploadWorkbook } from "./importDraft";
import { importProgram } from "./repo";

const REFUSALS: readonly RefusalCode[] = ["not_xlsx", "too_large", "xml_entities"];

function refusalOf(error: unknown): RefusalCode | "other" {
  const code = error instanceof ApiError ? (error.detail as { code?: unknown } | null)?.code : undefined;
  return REFUSALS.find((r) => r === code) ?? "other";
}

/** Every issue, grouped by kind in the order they first appear, each with its sheet and row. */
function Issues({ issues }: { issues: ImportIssue[] }) {
  const { t } = useTranslation();
  const groups = new Map<IssueCode, ImportIssue[]>();
  for (const issue of issues) groups.set(issue.code, [...(groups.get(issue.code) ?? []), issue]);
  const where = (i: ImportIssue) =>
    [
      i.row !== null ? t("program.import.at", { sheet: i.sheet, row: i.row }) : i.sheet,
      i.column,
      i.text,
    ]
      .filter(Boolean)
      .join(" · ");
  return (
    <section aria-labelledby="import-issues" className="flex flex-col gap-3">
      <h2 id="import-issues" className="text-lg font-semibold">
        {t("program.import.issues")}
      </h2>
      {issues.length === 0 && <p className="text-muted">{t("program.import.noIssues")}</p>}
      {[...groups].map(([code, list]) => {
        const title = t(`program.import.issue.${code}`);
        return (
          <div key={code} className="flex flex-col gap-1">
            <h3 className="font-semibold">{title}</h3>
            <ul aria-label={title} className="flex flex-col gap-0.5 text-sm text-muted">
              {list.map((issue, i) => (
                <li key={i}>{where(issue)}</li>
              ))}
            </ul>
          </div>
        );
      })}
    </section>
  );
}

/**
 * Program Import (#34): pick an .xlsx, the server reads it into a draft, the Athlete reviews
 * every issue and every unknown Exercise name, and only then is the Program created (new and
 * inactive, decision I3) and opened in the editor. Missing Exercise Tags from the file are
 * added first; a failure there creates nothing, so a retry never duplicates the Program.
 */
export function ProgramImportPage() {
  const { t } = useTranslation();
  const navigate = useNavigate();
  const queryClient = useQueryClient();
  const write = useProgramWrite();
  const catalog = useCatalog();
  const [draft, setDraft] = useState<ImportDraft | null>(null);
  const [resolutions, setResolutions] = useState<Resolutions | null>(null);

  const upload = useMutation({
    mutationFn: uploadWorkbook,
    networkMode: "always",
    onSuccess: (result) => {
      setResolutions(null);
      setDraft(result);
    },
  });

  const create = useMutation({
    networkMode: "always",
    mutationFn: async ({ draft, resolutions }: { draft: ImportDraft; resolutions: Resolutions }) => {
      const exercises = new Map((catalog.data?.exercises ?? []).map((e) => [e.id, e]));
      const tags = tagsToAdd(draft, resolutions, exercises);
      for (const [id, list] of tags) await updateExercise(id, { tags: list });
      if (tags.size > 0) {
        await syncCatalog(localDb);
        await queryClient.invalidateQueries({ queryKey: ["catalog"] });
      }
      return write(() => importProgram(localDb, draft, resolutions, new Date()));
    },
    onSuccess: (program) => navigate(`/program/${program.id}/edit`),
  });

  function reset() {
    setDraft(null);
    setResolutions(null);
    upload.reset();
    create.reset();
  }

  const rows = draft?.weeks.flatMap((w) => w.sessions) ?? [];

  return (
    <section className="flex flex-col gap-4 pt-2">
      <Link to="/program/list" className="text-sm text-muted">
        {t("program.back")}
      </Link>
      <h1 className="text-2xl font-bold">{t("program.import.title")}</h1>

      {!draft && (
        <>
          <p className="text-muted">{t("program.import.intro")}</p>
          <label className="flex flex-col gap-1">
            <span className="font-semibold">{t("program.import.file")}</span>
            <input
              type="file"
              accept={`.xlsx,${XLSX_TYPE}`}
              disabled={upload.isPending}
              onChange={(e) => {
                const file = e.target.files?.[0];
                e.target.value = "";
                if (file) upload.mutate(file);
              }}
            />
          </label>
          {upload.isPending && <p className="text-muted">{t("program.import.reading")}</p>}
          {upload.isError && (
            <p role="alert" className="text-sm text-danger">
              {t(`program.import.refused.${refusalOf(upload.error)}`)}
            </p>
          )}
        </>
      )}

      {draft && (
        <>
          <p className="font-semibold">
            {t("program.import.summary", {
              name: draft.program.name,
              weeks: draft.weeks.length,
              sessions: rows.length,
              exercises: rows.reduce((n, s) => n + s.rows.length, 0),
              attempts: draft.attempts.length,
            })}
          </p>
          <Issues issues={draft.issues} />
          {draft.weeks.length === 0 ? (
            <p className="text-muted">{t("program.import.noWeeks")}</p>
          ) : resolutions === null ? (
            <MatchReview results={draft.matches} onDone={setResolutions} />
          ) : (
            <div className="flex flex-col gap-2 rounded-xl border border-border bg-surface p-4">
              <p>{t("program.import.resolved")}</p>
              <p className="text-sm text-muted">{t("program.import.inactive")}</p>
              {create.isError && (
                <p role="alert" className="text-sm text-danger">
                  {t("program.import.createFailed")}
                </p>
              )}
              <button
                type="button"
                className="btn-primary"
                disabled={create.isPending}
                onClick={() => create.mutate({ draft, resolutions })}
              >
                {create.isPending ? t("program.import.creating") : t("program.import.create")}
              </button>
            </div>
          )}
          <button type="button" className="btn-secondary" onClick={reset}>
            {t("program.import.another")}
          </button>
        </>
      )}
    </section>
  );
}
