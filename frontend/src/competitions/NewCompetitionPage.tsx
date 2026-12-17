import { type FormEvent, useState } from "react";
import { useTranslation } from "react-i18next";
import { Link, useNavigate } from "react-router";
import { localDb } from "../db/local";
import { usePrograms } from "../programs/hooks";
import { useLogWrite } from "../workouts/hooks";
import { localDate, MAX_BODYWEIGHT_KG, parseDecimal } from "../workouts/logic";
import { startCompetition } from "../workouts/repo";
import type { RulesetId } from "../workouts/types";
import { RULESETS } from "./rulesets";

const MAX_NAME = 120;

/**
 * Start a Competition (#39): its name, date, federation and weigh-in, and the Program whose
 * Attempt Plan it follows. The active Program is offered first when it targets a Competition.
 */
export function NewCompetitionPage() {
  const { t } = useTranslation();
  const navigate = useNavigate();
  const write = useLogWrite();
  const programs = usePrograms();
  const [name, setName] = useState("");
  const [date, setDate] = useState(() => localDate(new Date()));
  const [ruleset, setRuleset] = useState<RulesetId>(RULESETS[0]!.id);
  const [weighIn, setWeighIn] = useState("");
  const [chosenProgram, setChosenProgram] = useState<string | undefined>(undefined);
  const [error, setError] = useState<string | null>(null);

  const targeting = (programs.data ?? []).filter((p) => p.competition_name);
  const programId = chosenProgram ?? targeting.find((p) => p.active)?.id ?? "";

  async function submit(event: FormEvent) {
    event.preventDefault();
    const kg = parseDecimal(weighIn, MAX_BODYWEIGHT_KG);
    if (!name.trim()) return setError(t("competition.nameRequired"));
    if (kg == null || kg <= 0) return setError(t("competition.weighInInvalid"));
    const workout = await write(() =>
      startCompetition(localDb, { name: name.trim(), date, ruleset, weighInKg: kg, programId: programId || null }, new Date()),
    );
    navigate(`/workout/${workout.id}`, { replace: true });
  }

  return (
    <section className="flex flex-col gap-4 pt-2">
      <Link to="/workout" className="text-sm text-muted">
        {t("workout.back")}
      </Link>
      <h1 className="text-2xl font-bold">{t("competition.title")}</h1>
      <form className="flex flex-col gap-3" onSubmit={(e) => void submit(e)} noValidate>
        <label className="flex flex-col gap-1">
          <span className="text-sm font-semibold">{t("competition.name")}</span>
          <input
            className="field"
            value={name}
            maxLength={MAX_NAME}
            onChange={(e) => setName(e.target.value)}
            autoComplete="off"
          />
        </label>
        <label className="flex flex-col gap-1">
          <span className="text-sm font-semibold">{t("competition.date")}</span>
          <input className="field" type="date" value={date} required onChange={(e) => setDate(e.target.value || date)} />
        </label>
        <label className="flex flex-col gap-1">
          <span className="text-sm font-semibold">{t("competition.federation")}</span>
          <select className="field" value={ruleset} onChange={(e) => setRuleset(e.target.value as RulesetId)}>
            {RULESETS.map((r) => (
              <option key={r.id} value={r.id}>
                {r.name}
              </option>
            ))}
          </select>
        </label>
        <label className="flex flex-col gap-1">
          <span className="text-sm font-semibold">{t("competition.weighIn")}</span>
          <input className="field" inputMode="decimal" value={weighIn} onChange={(e) => setWeighIn(e.target.value)} autoComplete="off" />
        </label>
        <label className="flex flex-col gap-1">
          <span className="text-sm font-semibold">{t("competition.program")}</span>
          <select className="field" value={programId} onChange={(e) => setChosenProgram(e.target.value)}>
            <option value="">{t("competition.noProgram")}</option>
            {targeting.map((p) => (
              <option key={p.id} value={p.id}>
                {t("competition.programOption", { name: p.name, competition: p.competition_name })}
              </option>
            ))}
          </select>
        </label>
        {error && (
          <p role="alert" className="text-sm text-danger">
            {error}
          </p>
        )}
        <button type="submit" className="btn-primary">
          {t("competition.start")}
        </button>
      </form>
    </section>
  );
}
