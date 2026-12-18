import type { TFunction } from "i18next";
import { useTranslation } from "react-i18next";
import { describePrescription, weekdayName } from "./format";
import type { DraftRow, DraftSession, DraftWeek, ImportDraft } from "./importDraft";

function dayOf(session: DraftSession, lang: string): string | null {
  return session.label ?? (session.weekday === null ? null : weekdayName(session.weekday, lang));
}

/** "3 × 8 @ 20 kg · RPE 7 · note": the load as written, whatever the Exercise turns out to be. */
function describeRow(row: DraftRow, t: TFunction, lang: string): string {
  const load = row.load_kg ? { min: row.load_kg, max: null } : null;
  return [describePrescription(row, "external", load, t, lang), row.note].filter(Boolean).join(" · ");
}

/** A Session's lines as read from the file. `unknown` names are marked; `current` stands out. */
function SessionRows({
  session,
  unknown,
  current,
}: {
  session: DraftSession;
  unknown: ReadonlySet<string>;
  current?: string;
}) {
  const { t, i18n } = useTranslation();
  const lang = i18n.resolvedLanguage ?? i18n.language;
  if (session.rows.length === 0) return <p className="text-sm text-muted">{session.rest ?? "–"}</p>;
  return (
    <ol className="flex flex-col gap-2 text-sm">
      {session.rows.map((row, index) => (
        <li
          key={index}
          aria-current={row.exercise === current || undefined}
          className={row.exercise === current ? "border-l-2 border-accent pl-2" : undefined}
        >
          <span className="font-medium">{row.exercise}</span>
          {unknown.has(row.exercise) && <span className="text-accent"> · {t("program.import.unknown")}</span>}
          <span className="block text-muted">{describeRow(row, t, lang)}</span>
        </li>
      ))}
    </ol>
  );
}

const unknownNames = (draft: ImportDraft) => new Set(draft.matches.filter((m) => !m.exact).map((m) => m.name));

/** The whole Program as read from the file, to look through while reviewing its names. */
export function DraftPreview({ draft, open }: { draft: ImportDraft; open: boolean }) {
  const { t, i18n } = useTranslation();
  const lang = i18n.resolvedLanguage ?? i18n.language;
  const unknown = unknownNames(draft);
  return (
    <details className="panel p-4" open={open}>
      <summary className="cursor-pointer font-semibold">{t("program.import.previewFile")}</summary>
      <div className="flex flex-col gap-5 pt-4">
        {draft.weeks.map((week, w) => (
          <section key={w} className="flex flex-col gap-3">
            <h2 className="text-lg font-semibold">
              {[t("program.week", { n: week.number }), week.phase].filter(Boolean).join(" · ")}
            </h2>
            {week.sessions.map((session, s) => (
              <div key={s} className="flex flex-col gap-2 border-t border-border pt-3">
                <h3 className="font-semibold first-letter:uppercase">
                  {dayOf(session, lang) ?? t("program.day", { n: s + 1 })}
                </h3>
                <SessionRows session={session} unknown={unknown} />
              </div>
            ))}
          </section>
        ))}
      </div>
    </details>
  );
}

function firstUse(weeks: DraftWeek[], name: string) {
  for (const week of weeks) {
    for (const session of week.sessions) {
      const row = session.rows.find((r) => r.exercise === name);
      if (row) return { week, session, row };
    }
  }
  return null;
}

/** Where the file first uses a written name, with the whole Session around it on demand. */
export function NameInFile({ draft, name }: { draft: ImportDraft; name: string }) {
  const { t, i18n } = useTranslation();
  const lang = i18n.resolvedLanguage ?? i18n.language;
  const use = firstUse(draft.weeks, name);
  if (!use) return null;
  const where = [t("program.week", { n: use.week.number }), dayOf(use.session, lang)].filter(Boolean).join(" · ");
  return (
    <div className="flex flex-col gap-1 text-sm">
      <p className="line-clamp-4 text-muted">
        {t("program.import.usedIn", { where, what: describeRow(use.row, t, lang) })}
      </p>
      <details>
        <summary className="cursor-pointer py-1 text-accent underline">{t("program.import.wholeSession")}</summary>
        <div className="pt-2">
          <SessionRows session={use.session} unknown={unknownNames(draft)} current={name} />
        </div>
      </details>
    </div>
  );
}
