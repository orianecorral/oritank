import { useState } from "react";
import { useTranslation } from "react-i18next";
import { Sheet } from "../calendar/Sheet";
import { shortDay } from "../calendar/text";
import { localDb } from "../db/local";
import { useLogWrite } from "../workouts/hooks";
import { readPasted } from "./paste";
import { savePeriods } from "./repo";
import type { Period } from "./types";

/** Paste a list of past periods, see what was understood, then add them all. */
export function PasteSheet({ periods, today, onClose }: { periods: readonly Period[]; today: string; onClose: () => void }) {
  const { t, i18n } = useTranslation();
  const lang = i18n.language;
  const write = useLogWrite();
  const [text, setText] = useState("");
  const [saving, setSaving] = useState(false);
  const found = readPasted(text, periods, today);
  // The year matters here: the list may go back a long way.
  const year = (day: string) => day.slice(0, 4);

  async function add() {
    setSaving(true);
    await write(() => savePeriods(localDb, found.periods, new Date()));
    onClose();
  }

  return (
    <Sheet title={t("cycle.paste")} subtitle={t("cycle.pasteHint")} onClose={onClose}>
      <textarea
        className="field min-h-36 py-2"
        aria-label={t("cycle.pasteLabel")}
        placeholder={t("cycle.pastePlaceholder")}
        value={text}
        onChange={(e) => setText(e.target.value)}
      />
      {found.periods.length > 0 && (
        <ul aria-label={t("cycle.understood")} className="flex flex-col text-sm">
          {found.periods.map((p) => (
            <li key={p.start_on} className="flex justify-between gap-3 border-t border-border py-1.5">
              <span className="font-semibold">
                {p.end_on ? t("cycle.fromTo", { from: shortDay(p.start_on, lang), to: shortDay(p.end_on, lang) }) : shortDay(p.start_on, lang)}
              </span>
              <span className="text-muted">{year(p.start_on)}</span>
            </li>
          ))}
        </ul>
      )}
      {found.known > 0 && <p className="text-sm text-muted">{t("cycle.known", { count: found.known })}</p>}
      {found.unread.length > 0 && (
        <p role="alert" className="text-sm text-danger">
          {t("cycle.unread", { lines: found.unread.join(" / ") })}
        </p>
      )}
      {text.trim() !== "" && found.periods.length === 0 && found.known === 0 && found.unread.length === 0 && (
        <p role="alert" className="text-sm text-danger">
          {t("cycle.noneFound")}
        </p>
      )}
      <button type="button" className="btn-primary" disabled={found.periods.length === 0 || saving} onClick={() => void add()}>
        {found.periods.length === 0 ? t("cycle.add") : t("cycle.addAll", { count: found.periods.length })}
      </button>
    </Sheet>
  );
}
