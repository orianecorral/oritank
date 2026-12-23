"""Program Import (#34): read an .xlsx into a Program draft, exactly as written, with no AI.

One header-driven reader covers the standard oritank template (``Programme``, ``Semaine N``,
``Compète``, ``Règles``) and the Athlete's two gym-split layouts (one long sheet with every Week
stacked; one sheet per Week with a title row). A coach's block sheet has its own reader
(``coach_sheet``). Each sheet is classified by its header row,
found in the first rows by header text (French or English), never by position.

The result is a draft for the review screen: nothing is written, and nothing the reader could
not use is dropped silently. Every cell it cannot read becomes an ``Issue`` with its sheet and
row, and its text is kept in the Prescription's note (decision I2). Formulas are never
evaluated nor read (I4).

**Safety.** The bytes stay in memory for the call and are never stored. Before openpyxl sees
them, ``check_archive`` bounds the upload, the zip members, their total uncompressed size and
their compression ratio, and refuses any XML part that declares a DOCTYPE or an entity;
openpyxl itself parses with defusedxml. Sheets, rows and columns read are bounded.
"""

import io
import itertools
import math
import re
import zipfile
from dataclasses import dataclass, field
from datetime import date, datetime
from itertools import islice

from openpyxl import load_workbook

from oritank.catalog.text import normalise_name
from oritank.programs import coach_sheet
from oritank.programs.grammar import (
    Unreadable,
    day_label,
    parse_attempt,
    parse_load,
    parse_prescription,
    parse_rpe,
    split_name,
    week_number,
)

MAX_UPLOAD_BYTES = 2 * 1024 * 1024
MAX_MEMBERS = 500
MAX_UNCOMPRESSED = 30 * 1024 * 1024
MAX_RATIO = 100  # uncompressed / compressed, for members above RATIO_FLOOR
RATIO_FLOOR = 1024 * 1024
MAX_SHEETS = 50
MAX_ROWS = 5000
MAX_COLS = 30
HEADER_ROWS = 5
MAX_NOTE = 2000
MAX_NAME = 200
MAX_TAG = 40
MAX_ISSUE_TEXT = 200

_XML_PARTS = (".xml", ".rels", ".vml")
_DECLARATIONS = re.compile(rb"<!\s*(?:DOCTYPE|ENTITY)", re.IGNORECASE)


class ImportRefused(Exception):
    """The file is not read at all. ``code`` is for the phone's message."""

    def __init__(self, code: str) -> None:
        super().__init__(code)
        self.code = code


# --- the draft -----------------------------------------------------------------------------------


@dataclass
class Issue:
    code: str
    sheet: str | None = None
    row: int | None = None
    column: str | None = None
    text: str | None = None


@dataclass
class DraftRow:
    """One Prescription to be. ``exercise`` is the name the matcher resolves."""

    sheet: str
    row: int
    exercise: str
    tag: str | None
    sets: int
    reps_min: int | None = None
    reps_max: int | None = None
    amrap: bool = False
    per_side: bool = False
    percent_min: float | None = None
    percent_max: float | None = None
    rpe_min: float | None = None
    rpe_max: float | None = None
    load_kg: float | None = None
    emom_minutes: int | None = None
    superset: bool = False
    superset_group: str | None = None
    note: str | None = None


@dataclass
class DraftSession:
    label: str | None
    weekday: int | None
    rest: str | None = None  # the day's own label on a row without an Exercise ("Repos")
    rows: list[DraftRow] = field(default_factory=list)


@dataclass
class DraftWeek:
    number: int
    phase: str | None = None
    sessions: list[DraftSession] = field(default_factory=list)


@dataclass
class DraftAttempt:
    sheet: str
    row: int
    exercise: str
    opener_kg: float | None
    second_kg: float | None
    third_kg: float | None
    rules: str | None


@dataclass
class Draft:
    name: str
    note: str | None = None
    competition_name: str | None = None
    competition_date: date | None = None
    weeks: list[DraftWeek] = field(default_factory=list)
    attempts: list[DraftAttempt] = field(default_factory=list)
    issues: list[Issue] = field(default_factory=list)

    def exercise_names(self) -> list[str]:
        """Every distinct written Exercise name, in order of appearance."""
        names = [r.exercise for w in self.weeks for s in w.sessions for r in s.rows]
        names += [a.exercise for a in self.attempts]
        return list(dict.fromkeys(names))


# --- the archive check ---------------------------------------------------------------------------


def check_archive(data: bytes) -> None:
    """Refuse anything that is not a small, plain .xlsx before an XML parser reads it."""
    if len(data) > MAX_UPLOAD_BYTES:
        raise ImportRefused("too_large")
    try:
        archive = zipfile.ZipFile(io.BytesIO(data))
    except (zipfile.BadZipFile, ValueError, OSError):
        raise ImportRefused("not_xlsx") from None
    with archive:
        infos = archive.infolist()
        names = {i.filename for i in infos}
        if "[Content_Types].xml" not in names or "xl/workbook.xml" not in names:
            raise ImportRefused("not_xlsx")
        if len(infos) > MAX_MEMBERS or sum(i.file_size for i in infos) > MAX_UNCOMPRESSED:
            raise ImportRefused("too_large")
        for info in infos:
            if info.file_size > RATIO_FLOOR and info.file_size > MAX_RATIO * max(
                info.compress_size, 1
            ):
                raise ImportRefused("too_large")
            if info.flag_bits & 0x1:  # encrypted member
                raise ImportRefused("not_xlsx")
            if info.filename.lower().endswith(_XML_PARTS):
                try:
                    # Reading stops at the declared size, which the total above bounds.
                    part = archive.read(info)
                except (zipfile.BadZipFile, NotImplementedError, ValueError, OSError):
                    raise ImportRefused("not_xlsx") from None
                # A NUL byte means a UTF-16 or UTF-32 part, where the search below would not
                # see a declaration. Excel only writes UTF-8.
                if b"\x00" in part:
                    raise ImportRefused("not_xlsx")
                if _DECLARATIONS.search(part):
                    raise ImportRefused("xml_entities")


# --- reading -------------------------------------------------------------------------------------

_HEADERS = {
    "week": {"semaine", "week", "sem"},
    "day": {"jour", "day", "seance", "session"},
    "tag": {"upper lower pullups", "upper lower pull ups", "tag", "tags", "categorie", "category"},
    "exercise": {"exercice", "exercise", "exercices", "exercises"},
    "prescription": {
        "series x rep",
        "series x reps",
        "sets x reps",
        "sets x rep",
        "series",
        "sets",
        "prescription",
    },
    "load": {"charge", "load", "kg", "charge kg", "load kg"},
    "rpe": {"rpe"},
}
_ATTEMPT_HEADERS = {
    "lift": {"mouvement", "lift", "movement", "exercice", "exercise"},
    "opener": {"opener", "1er essai", "first", "1st", "first attempt"},
    "second": {"2e essai", "2eme essai", "second", "2nd", "second attempt"},
    "third": {"3e essai", "3eme essai", "third", "3rd", "third attempt"},
    "rules": {"regle", "regles", "rule", "rules"},
}
_PROGRAMME_SHEETS = {"programme", "program"}
_RULES_SHEETS = {"regles", "rules", "notation"}
_PROGRAMME_LABELS = {
    "name": {"nom", "name", "programme", "program", "nom du programme", "program name"},
    "start": {"date de debut", "start date", "debut", "start"},
    "competition": {"competition", "compete", "competition cible", "target competition"},
    "competition_date": {"date de competition", "competition date", "date competition"},
    "federation": {"federation"},
    "note": {"note", "notes"},
}
_DATE = re.compile(r"(\d{4})-(\d{2})-(\d{2})|(\d{1,2})/(\d{1,2})/(\d{4})")

Cell = tuple[object, bool]  # (value, is a formula)


def _flat(value) -> str:
    return " ".join(str(value).split())


def _short(value) -> str:
    return _flat(value)[:MAX_ISSUE_TEXT]


def _blank(value) -> bool:
    return value is None or (isinstance(value, str) and not value.strip())


def _key(value) -> str:
    return normalise_name(value) if isinstance(value, str) else ""


def _as_date(value) -> date | None:
    if isinstance(value, datetime):
        return value.date()
    if isinstance(value, date):
        return value
    m = _DATE.fullmatch(_flat(value)) if isinstance(value, str) else None
    if m is None:
        return None
    try:
        if m[1]:
            return date(int(m[1]), int(m[2]), int(m[3]))
        return date(int(m[6]), int(m[5]), int(m[4]))
    except ValueError:
        return None


def _is_count(value) -> bool:
    return isinstance(value, int | float) and not isinstance(value, bool)


def _map_header(row: list[Cell], names: dict[str, set[str]]) -> dict[str, int]:
    found: dict[str, int] = {}
    for col, (value, _) in enumerate(row):
        key = _key(value)
        for field_name, spellings in names.items():
            if key in spellings and field_name not in found:
                found[field_name] = col
                break
    return found


def _stem(filename: str) -> str:
    base = re.split(r"[\\/]", filename)[-1]
    base = re.sub(r"\.xls[xm]?$", "", base, flags=re.IGNORECASE).strip()
    return base[:120] or "Programme"


def read_workbook(data: bytes, filename: str) -> Draft:
    check_archive(data)
    try:
        wb = load_workbook(io.BytesIO(data), read_only=True, data_only=False, keep_links=False)
    except Exception:  # openpyxl raises many kinds on a malformed part
        raise ImportRefused("not_xlsx") from None
    try:
        sheets = wb.worksheets
        if len(sheets) > MAX_SHEETS:
            raise ImportRefused("too_large")
        try:
            tables = [(ws.title, _cells(ws)) for ws in sheets]
        except ImportRefused:
            raise
        except Exception:
            raise ImportRefused("not_xlsx") from None
    finally:
        wb.close()
    return _Reader(_stem(filename)).read(tables)


def _cells(ws) -> list[list[Cell]]:
    rows = []
    for row in islice(ws.iter_rows(max_col=MAX_COLS), MAX_ROWS + 1):
        rows.append([(c.value, getattr(c, "data_type", None) == "f") for c in row])
    if len(rows) > MAX_ROWS:
        raise ImportRefused("too_large")
    return rows


class _Reader:
    def __init__(self, name: str) -> None:
        self.draft = Draft(name=name)
        self.weeks: dict[int, DraftWeek] = {}
        self.phases: dict[int, str] = {}
        # A Session is the day as written, so "Jour 1" and "Jour 2" stay two (#35).
        self.sessions: dict[tuple[int, str | None], DraftSession] = {}

    def flag(self, code: str, sheet=None, row=None, column=None, text=None) -> None:
        issue = Issue(code, sheet, row, column, _short(text) if text is not None else None)
        self.draft.issues.append(issue)

    def read(self, tables: list[tuple[str, list[list[Cell]]]]) -> Draft:
        for title, rows in tables:
            self.sheet(title, rows)
        for number in sorted(self.weeks):
            week = self.weeks[number]
            week.phase = self.phases.get(number)
            for session in week.sessions:
                self.supersets(session)
            self.draft.weeks.append(week)
        if not self.draft.weeks:
            self.flag("no_weeks")
        return self.draft

    def sheet(self, title: str, rows: list[list[Cell]]) -> None:
        if any(coach_sheet.is_header(_map_header(row, coach_sheet.HEADERS)) for row in rows):
            return self.coach_sheet(title, rows)
        for i, row in enumerate(rows[:HEADER_ROWS]):
            week_cols = _map_header(row, _HEADERS)
            if "exercise" in week_cols and "prescription" in week_cols:
                return self.week_sheet(title, rows, i, row, week_cols)
            attempt_cols = _map_header(row, _ATTEMPT_HEADERS)
            if "lift" in attempt_cols and "opener" in attempt_cols:
                return self.attempt_sheet(title, rows, i, row, attempt_cols)
        if _key(title) in _PROGRAMME_SHEETS:
            return self.programme_sheet(title, rows)
        if _key(title) in _RULES_SHEETS:
            return None
        if any(not _blank(v) for row in rows for v, _ in row):
            self.flag("ignored_sheet", title)
        return None

    def data_rows(self, title, rows, header_index, header, columns):
        """Yield (row number, {field: value}) for each non-empty row under the header, after
        flagging formulas and cells in unknown columns."""
        known = set(columns.values())
        names = {f: _flat(header[c][0]) for f, c in columns.items()}
        for offset, row in enumerate(rows[header_index + 1 :]):
            number = header_index + offset + 2
            if all(_blank(v) for v, _ in row):
                continue
            values: dict[str, object] = {}
            formulas: set[str] = set()
            for col, (value, formula) in enumerate(row):
                if _blank(value):
                    continue
                if formula:
                    column = names.get(next((f for f, c in columns.items() if c == col), ""))
                    self.flag("formula", title, number, column, value)
                    formulas.update(f for f, c in columns.items() if c == col)
                elif col not in known:
                    column = _flat(header[col][0]) if col < len(header) and header[col][0] else None
                    self.flag("ignored_cell", title, number, column, value)
            for f, c in columns.items():
                if c < len(row) and not row[c][1] and not _blank(row[c][0]):
                    values[f] = row[c][0]
            yield number, values, formulas, names

    # --- week tables -----------------------------------------------------------------------------

    def week_sheet(self, title, rows, header_index, header, columns) -> None:
        sheet_week = week_number(title)
        week_no: int | None = None
        day: str | None = None
        for number, values, formulas, names in self.data_rows(
            title, rows, header_index, header, columns
        ):
            if "week" in values:
                parsed = week_number(values["week"])
                if parsed is None:
                    self.flag("missing_week", title, number, names["week"], values["week"])
                    continue
                if parsed != week_no:
                    day = None
                week_no = parsed
            elif week_no is None:
                week_no = sheet_week
            if week_no is None:
                self.flag("missing_week", title, number)
                continue
            if values.keys() == {"week"}:  # a Week with no Session yet (#35)
                self.weeks.setdefault(week_no, DraftWeek(week_no))
                continue
            if "day" in values:
                day = _flat(values["day"])
            session = self.session(week_no, day)
            self.week_row(title, number, values, formulas, names, session)

    def session(self, week_no: int, day: str | None) -> DraftSession:
        week = self.weeks.setdefault(week_no, DraftWeek(week_no))
        key = (week_no, day.casefold() if day is not None else None)
        if key not in self.sessions:
            self.sessions[key] = DraftSession(*day_label(day))
            week.sessions.append(self.sessions[key])
        return self.sessions[key]

    def week_row(self, title, number, values, formulas, names, session: DraftSession) -> None:
        parts = split_name(values.get("exercise"))
        tag = _flat(values["tag"])[:MAX_TAG] if "tag" in values else None
        if not parts.name:
            others = [values[f] for f in ("prescription", "load", "rpe") if f in values]
            if "exercise" not in values and not others:
                if tag and "exercise" not in formulas:
                    session.rest = tag[:80]
                return
            if "exercise" not in formulas:
                text = " · ".join(_flat(v) for v in [values.get("exercise"), *others] if v)
                self.flag("missing_exercise", title, number, names.get("exercise"), text)
            return

        notes = list(parts.notes)
        unread: list[str] = []

        def unreadable(code: str, field_name: str) -> None:
            self.flag(code, title, number, names[field_name], values[field_name])
            unread.append(f"{names[field_name]}: {_flat(values[field_name])}")

        prescribed = None
        try:
            prescribed = parse_prescription(values.get("prescription"))
        except Unreadable:
            unreadable("unparsed_prescription", "prescription")
        else:
            if prescribed is None and "prescription" not in formulas:
                self.flag("missing_prescription", title, number, names["prescription"])
        if prescribed is not None and prescribed.note:
            notes.append(prescribed.note)

        load = None
        try:
            load = parse_load(values.get("load"))
        except Unreadable:
            unreadable("unparsed_load", "load")

        rpe = None
        try:
            rpe = parse_rpe(values.get("rpe"))
        except Unreadable:
            unreadable("unparsed_rpe", "rpe")
        in_cell = (prescribed.rpe_min, prescribed.rpe_max) if prescribed else (None, None)
        if rpe is not None and in_cell[0] is not None and rpe != in_cell:
            self.flag("rpe_conflict", title, number, names["rpe"], values["rpe"])
        rpe_min, rpe_max = rpe if rpe is not None else in_cell

        row = DraftRow(
            sheet=title,
            row=number,
            exercise=parts.name[:MAX_NAME],
            tag=tag,
            sets=prescribed.sets if prescribed else 1,
            superset=parts.superset,
            superset_group=parts.superset_label,
            rpe_min=rpe_min,
            rpe_max=rpe_max,
            load_kg=load.kg if load else (prescribed.band_kg if prescribed else None),
            note=(" · ".join(notes + unread))[:MAX_NOTE] or None,
        )
        if prescribed is not None:
            row.reps_min, row.reps_max = prescribed.reps_min, prescribed.reps_max
            row.amrap, row.per_side = prescribed.amrap, prescribed.per_side
            row.percent_min, row.percent_max = prescribed.percent_min, prescribed.percent_max
            row.emom_minutes = prescribed.emom_minutes
        session.rows.append(row)

    def supersets(self, session: DraftSession) -> None:
        """Rows marked ``(superset X)`` form group X wherever they sit (#35). Consecutive bare
        ``(superset)`` rows share the next letter no label uses (A, B…); a lone one is an
        orphan. An EMOM Superset alternates minutes, so each row gets its share of them."""
        labelled: dict[str, list[DraftRow]] = {}
        runs: list[list[DraftRow]] = []
        previous = False
        for row in session.rows:
            bare = row.superset and row.superset_group is None
            if row.superset_group is not None:
                labelled.setdefault(row.superset_group, []).append(row)
            elif bare and previous:
                runs[-1].append(row)
            elif bare:
                runs.append([row])
            previous = bare
        groups = list(labelled.items())
        letters = (chr(ord("A") + i % 26) for i in itertools.count())
        for run in runs:
            if len(run) == 1:
                self.flag("orphan_superset", run[0].sheet, run[0].row, None, run[0].exercise)
                continue
            label = next(x for x in letters if x not in labelled)
            for row in run:
                row.superset_group = label
            groups.append((label, run))
        for _label, group in groups:
            if all(r.emom_minutes for r in group):
                for row in group:
                    row.sets = max(1, math.ceil(row.emom_minutes / len(group)))  # type: ignore[operator]

    # --- a coach's block sheet -------------------------------------------------------------------

    def coach_sheet(self, title, rows) -> None:
        """Weeks, Sessions and rows are told apart by their text. Anything around the tables
        (bests, the weekly questions) is flagged once per stretch of rows."""
        week_title: str | None = title
        week: DraftWeek | None = None
        last_session = 0
        session: DraftSession | None = None
        columns: dict[str, int] = {}
        names: dict[str, str] = {}
        outside: list[str] = []  # the texts of the current stretch
        outside_from = 0

        def close_stretch() -> None:
            if outside:
                self.flag("ignored_cell", title, outside_from, None, " · ".join(outside))
                outside.clear()

        for number, row in enumerate(rows, start=1):
            texts = [_flat(v) for v, formula in row if not _blank(v) and not formula]
            for value, formula in row:
                if formula:
                    self.flag("formula", title, number, None, value)
            if not texts:
                continue
            if found := next(filter(None, map(coach_sheet.week_title, texts)), None):
                # Under a header, "Semaine 1" in the margin only repeats the title.
                if session is None or not columns or len(texts) == 1:
                    close_stretch()
                    week_title, week, session, columns = found, None, None, {}
                    continue
            if starts := next(filter(None, map(coach_sheet.session_title, texts)), None):
                place_in_week, name = starts
                close_stretch()
                # Back to "Séance 1" with no title above: the coach copied a Week and went on.
                if week is not None and place_in_week == 1 and last_session > 1:
                    week, week_title = None, None
                last_session = place_in_week
                if week is None:
                    place = len(self.weeks) + 1
                    week = self.weeks[place] = DraftWeek(place)
                    written = week_title and coach_sheet.phase(week_title, place)
                    if written:
                        self.phases[place] = written
                session = DraftSession(name[:80] if name else None, None)
                week.sessions.append(session)
                columns = {}
                continue
            header = _map_header(row, coach_sheet.HEADERS)
            if coach_sheet.is_header(header):
                columns, names = header, {f: _flat(row[c][0]) for f, c in header.items()}
                continue
            cells = {
                f: row[c][0] for f, c in columns.items() if not _blank(row[c][0]) and not row[c][1]
            }
            if session is not None and ("exercise" in cells or _is_count(cells.get("sets"))):
                close_stretch()
                self.coach_row(title, number, cells, names, session)
            elif [_key(t) for t in texts] != ["repos"]:  # a rest day between two Sessions
                if not outside:
                    outside_from = number
                outside.extend(texts)
        close_stretch()

    def coach_row(self, title, number, cells, names, session: DraftSession) -> None:
        parts = split_name(cells.get("exercise"))
        if not parts.name:
            text = " · ".join(_flat(v) for v in cells.values())
            self.flag("missing_exercise", title, number, names["exercise"], text)
            return
        notes = list(parts.notes)
        unread: list[str] = []

        def unreadable(code: str, *fields: str) -> None:
            written = " x ".join(_flat(cells[f]) for f in fields if f in cells)
            self.flag(code, title, number, names[fields[0]], written)
            unread.append(f"{names[fields[0]]}: {written}")

        prescribed = None
        if "sets" not in cells:
            self.flag("missing_prescription", title, number, names["sets"])
        else:
            try:
                prescribed, hold = coach_sheet.read_sets(cells["sets"], cells.get("reps"))
                if hold:
                    notes.append(hold)
            except Unreadable:
                unreadable("unparsed_prescription", "sets", "reps")
        intensity = None
        try:
            intensity = coach_sheet.read_intensity(cells.get("intensity"))
        except Unreadable:
            unreadable("unparsed_rpe", "intensity")
        load = None
        try:
            load = coach_sheet.read_load(cells.get("load"), intensity)
        except Unreadable:
            unreadable("unparsed_load", "load")
        if "notes" in cells:
            notes.append(str(cells["notes"]).strip())
        if not coach_sheet.blank(cells.get("rest")):
            notes.append(f"{names['rest'].capitalize()}: {_flat(cells['rest'])}")
        if not coach_sheet.to_fill_in(cells.get("felt")):
            notes.append(f"RPE ressenti: {_flat(cells['felt'])}")

        row = DraftRow(
            sheet=title,
            row=number,
            exercise=parts.name[:MAX_NAME],
            tag=None,
            sets=prescribed.sets if prescribed else 1,
            superset=parts.superset,
            superset_group=parts.superset_label,
            load_kg=load,
            note=(" · ".join(unread + notes))[:MAX_NOTE] or None,
        )
        if prescribed is not None:
            row.reps_min, row.reps_max = prescribed.reps_min, prescribed.reps_max
            row.amrap, row.per_side = prescribed.amrap, prescribed.per_side
        if intensity is not None:
            row.rpe_min, row.rpe_max = intensity.rpe_min, intensity.rpe_max
            row.percent_min, row.percent_max = intensity.percent_min, intensity.percent_max
        session.rows.append(row)

    # --- the attempt sheet -----------------------------------------------------------------------

    def attempt_sheet(self, title, rows, header_index, header, columns) -> None:
        for number, values, _formulas, names in self.data_rows(
            title, rows, header_index, header, columns
        ):
            parts = split_name(values.get("lift"))
            if not parts.name:
                if any(f != "lift" for f in values):
                    self.flag("missing_exercise", title, number, names["lift"])
                continue
            rules = list(parts.notes)
            kg: dict[str, float | None] = {}
            for f in ("opener", "second", "third"):
                kg[f], text = parse_attempt(values.get(f))
                if text is not None:
                    rules.append(f"{names[f]}: {text}")
            if "rules" in values:
                rules.append(str(values["rules"]).strip())
            self.draft.attempts.append(
                DraftAttempt(
                    sheet=title,
                    row=number,
                    exercise=parts.name[:MAX_NAME],
                    opener_kg=kg["opener"],
                    second_kg=kg["second"],
                    third_kg=kg["third"],
                    rules="\n".join(rules)[:MAX_NOTE] or None,
                )
            )

    # --- the Programme sheet ---------------------------------------------------------------------

    def programme_sheet(self, title, rows) -> None:
        notes: list[str] = []
        table = False
        for i, row in enumerate(rows):
            number = i + 1
            cells = [v for v, _ in row] + [None, None]
            label, value = cells[0], cells[1]
            if all(_blank(v) for v in cells):
                continue
            if any(f for _, f in row):
                self.flag("formula", title, number, None, next(v for v, f in row if f))
                continue
            key = _key(label)
            if key in _HEADERS["week"] and _key(value) == "phase":
                table = True
                continue
            if table:
                week = week_number(label)
                if week is not None and not _blank(value):
                    self.phases[week] = _flat(value)[:40]
                    continue
                self.flag(
                    "ignored_cell", title, number, None, label if not _blank(label) else value
                )
                continue
            field_name = next((f for f, s in _PROGRAMME_LABELS.items() if key in s), None)
            if field_name is None or _blank(value):
                self.flag(
                    "ignored_cell", title, number, None, label if not _blank(label) else value
                )
                continue
            written = _flat(label)
            if field_name == "name":
                self.draft.name = _flat(value)[:120]
            elif field_name == "competition":
                self.draft.competition_name = _flat(value)[:120]
            elif field_name == "competition_date":
                parsed = _as_date(value)
                if parsed is None:
                    self.flag("ignored_cell", title, number, written, value)
                self.draft.competition_date = parsed
            elif field_name == "start":
                parsed = _as_date(value)
                notes.append(f"{written}: {parsed.isoformat() if parsed else _flat(value)}")
            elif field_name == "federation":
                notes.append(f"{written}: {_flat(value)}")
            else:
                notes.append(str(value).strip())
        self.draft.note = "\n".join(notes)[:MAX_NOTE] or None
