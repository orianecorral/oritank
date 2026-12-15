import { useTranslation } from "react-i18next";
import { criterionText, RULESETS, type Ruleset, rulesetsJudging } from "./rulesets";

/**
 * The Ruleset criteria on a Competition Lift's Exercise Sheet (#39): one list per federation
 * that judges the Exercise, read from the bundled Rulesets file. A federation whose criteria are
 * not written yet (#38) shows a placeholder.
 */
export function RulesetCriteria({ exerciseId, rulesets = RULESETS }: { exerciseId: string; rulesets?: readonly Ruleset[] }) {
  const { t, i18n } = useTranslation();
  const judging = rulesetsJudging(exerciseId, rulesets);
  if (judging.length === 0) {
    return (
      <p data-slot="ruleset-criteria" className="text-sm text-muted">
        {t("sheet.rulesetPending")}
      </p>
    );
  }
  return (
    <div data-slot="ruleset-criteria" className="flex flex-col gap-3">
      {judging.map(({ ruleset, lift }) => (
        <div key={ruleset.id} className="flex flex-col gap-1">
          <h3 className="font-semibold">{ruleset.name}</h3>
          {lift.criteria.length === 0 ? (
            <p className="text-sm text-muted">{t("sheet.rulesetFederationPending", { federation: ruleset.name })}</p>
          ) : (
            <ul aria-label={ruleset.name} className="flex list-disc flex-col gap-1 pl-5">
              {lift.criteria.map((criterion, index) => (
                <li key={index}>{criterionText(criterion, i18n.language)}</li>
              ))}
            </ul>
          )}
        </div>
      ))}
    </div>
  );
}
