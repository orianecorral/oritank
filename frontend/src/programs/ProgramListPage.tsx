import { useState } from "react";
import { useTranslation } from "react-i18next";
import { Link, useNavigate } from "react-router";
import { localDb } from "../db/local";
import { ExportButton } from "../exports/ExportButton";
import { usePrograms, useProgramWrite } from "./hooks";
import { activateProgram, createProgram } from "./repo";

export const MAX_PROGRAM_NAME = 120;

/** Every Program: make one active, open one in the editor, or build a new one from scratch. */
export function ProgramListPage() {
  const { t } = useTranslation();
  const navigate = useNavigate();
  const write = useProgramWrite();
  const programs = usePrograms();
  const [name, setName] = useState("");

  async function create(e: React.FormEvent) {
    e.preventDefault();
    const trimmed = name.trim();
    if (!trimmed) return;
    const program = await write(() => createProgram(localDb, trimmed, new Date()));
    navigate(`/program/${program.id}/edit`);
  }

  return (
    <section className="flex flex-col gap-4 pt-2">
      <Link to="/program" className="text-sm text-muted">
        {t("program.back")}
      </Link>
      <h1 className="text-2xl font-bold">{t("program.list.title")}</h1>
      {programs.data && programs.data.length === 0 && <p className="text-muted">{t("program.list.none")}</p>}
      {programs.data && programs.data.length > 0 && (
        <ul aria-label={t("program.list.title")} className="flex flex-col divide-y divide-border">
          {programs.data.map((p) => (
            <li key={p.id} className="flex min-h-12 items-center justify-between gap-2 py-2">
              <Link to={`/program/${p.id}/edit`} className="font-semibold">
                {p.name}
              </Link>
              {p.active ? (
                <span className="rounded-full bg-accent px-2 py-0.5 text-xs font-semibold text-accent-text">
                  {t("program.list.active")}
                </span>
              ) : (
                <button
                  type="button"
                  className="btn-secondary min-h-10 text-sm"
                  aria-label={t("program.list.activateOf", { name: p.name })}
                  onClick={() => void write(() => activateProgram(localDb, p.id, new Date()))}
                >
                  {t("program.list.activate")}
                </button>
              )}
            </li>
          ))}
        </ul>
      )}
      <Link to="/program/import" className="btn-secondary text-center">
        {t("program.list.import")}
      </Link>
      <ExportButton path="/programs/template" fallbackName="oritank-modele.xlsx" label={t("program.list.template")} />
      <ClaudeInstruction />
      <form onSubmit={(e) => void create(e)} className="flex flex-col gap-2 rounded-xl border border-border bg-surface p-4">
        <label className="flex flex-col gap-1">
          <span className="font-semibold">{t("program.list.newName")}</span>
          <input
            className="field"
            value={name}
            maxLength={MAX_PROGRAM_NAME}
            onChange={(e) => setName(e.target.value)}
            autoComplete="off"
          />
        </label>
        <button type="submit" className="btn-primary" disabled={name.trim() === ""}>
          {t("program.list.create")}
        </button>
      </form>
    </section>
  );
}

/** The ready-made text that asks Claude to write a Program in the oritank template (E4). */
function ClaudeInstruction() {
  const { t } = useTranslation();
  const [copied, setCopied] = useState<"idle" | "copied" | "failed">("idle");
  const text = t("program.list.instructionText");

  async function copy() {
    try {
      await navigator.clipboard.writeText(text);
      setCopied("copied");
    } catch {
      setCopied("failed");
    }
  }

  return (
    <section aria-labelledby="claude-instruction" className="flex flex-col gap-2 rounded-xl border border-border bg-surface p-4">
      <h2 id="claude-instruction" className="font-semibold">
        {t("program.list.instructionTitle")}
      </h2>
      <p className="text-sm text-muted">{t("program.list.instruction")}</p>
      <p className="select-all whitespace-pre-wrap rounded-lg bg-bg p-2 text-sm">{text}</p>
      <button type="button" className="btn-secondary" onClick={() => void copy()}>
        {t("program.list.copy")}
      </button>
      {copied === "copied" && (
        <p role="status" className="text-sm text-ok">
          {t("program.list.copied")}
        </p>
      )}
      {copied === "failed" && (
        <p role="alert" className="text-sm text-danger">
          {t("program.list.copyFailed")}
        </p>
      )}
    </section>
  );
}
