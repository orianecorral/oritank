"""Program Export (#35): a Program as the standard oritank template, which Program Import (#34)
reads back as the same Program.

The writer emits only what the importer reads (``PLAN-35-exports.md`` has the contract):
``Programme``, one ``Semaine N`` sheet per Week, ``Compète`` when the Program has Attempt
Plans, and ``Règles``, which explains the columns and spellings and which the importer skips.
The blank template is the same writer over an invented example Week.

**Safety.** Every text cell is stored as text (``data_type = "s"``), never as a formula, and a
text starting with ``=``, ``+``, ``-`` or ``@`` also gets Excel's quote prefix, so it stays text
when the cell is edited and is read back unchanged (decision E3).

Known limits, also written in ``Règles``: an EMOM's sets come back from its minutes (shared
between the rows of an EMOM Superset); two Sessions of one Week written with the same day
merge; a Session name that reads as a day (``Lundi``, ``Jour 2``) is read as one; parentheses
inside a name or a note are written as brackets; spaces inside a note are collapsed.
"""

import io
import uuid
from dataclasses import dataclass, field
from datetime import date

from openpyxl import Workbook
from openpyxl.styles import Font
from openpyxl.worksheet.worksheet import Worksheet
from sqlalchemy import select
from sqlalchemy.orm import Session

from oritank.catalog import personal
from oritank.catalog.models import Exercise
from oritank.models import Athlete
from oritank.ownership import get_owned, scoped
from oritank.programs.models import (
    AttemptPlan,
    Prescription,
    Program,
    ProgramSession,
    ProgramWeek,
)

XLSX_TYPE = "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet"
WEEK_HEADER = (
    "Semaine",
    "Jour",
    "Upper/Lower/Pullups",
    "Exercice",
    "Séries x Rep",
    "Charge",
    "RPE",
)
ATTEMPT_HEADER = ("Mouvement", "Opener", "2e essai", "3e essai", "Règle")
WEEKDAYS = ("Lundi", "Mardi", "Mercredi", "Jeudi", "Vendredi", "Samedi", "Dimanche")
_FORMULA_START = ("=", "+", "-", "@")
_BOLD = Font(bold=True)


# --- what the writer takes -----------------------------------------------------------------------


@dataclass
class ExportPrescription:
    exercise: str  # the Athlete's display name
    sets: int
    tag: str | None = None
    reps_min: int | None = None
    reps_max: int | None = None
    amrap: bool = False
    per_side: bool = False
    percent_min: float | None = None
    percent_max: float | None = None
    rpe_min: float | None = None
    rpe_max: float | None = None
    load_kg: float | None = None
    assisted: bool = False  # the load is assistance: written negative
    emom_minutes: int | None = None
    superset_group: str | None = None
    note: str | None = None


@dataclass
class ExportSession:
    name: str | None = None
    weekday: int | None = None
    prescriptions: list[ExportPrescription] = field(default_factory=list)


@dataclass
class ExportWeek:
    number: int  # position + 1
    phase: str | None = None
    sessions: list[ExportSession] = field(default_factory=list)


@dataclass
class ExportAttempt:
    exercise: str
    opener_kg: float | None = None
    second_kg: float | None = None
    third_kg: float | None = None
    rules: str | None = None


@dataclass
class ExportProgram:
    name: str
    note: str | None = None
    competition_name: str | None = None
    competition_date: date | None = None
    weeks: list[ExportWeek] = field(default_factory=list)
    attempts: list[ExportAttempt] = field(default_factory=list)


# --- cells ---------------------------------------------------------------------------------------


def put(ws: Worksheet, row: int, column: int, value) -> None:
    """Write one cell. Text is always text: never a formula, quote-prefixed when it starts
    like one (E3)."""
    if value is None:
        return
    cell = ws.cell(row=row, column=column)
    cell.value = value
    if isinstance(value, str):
        cell.data_type = "s"
        if value.startswith(_FORMULA_START):
            cell.quotePrefix = True
    elif isinstance(value, date):
        cell.number_format = "yyyy-mm-dd"


def put_row(ws: Worksheet, row: int, values, *, bold: bool = False) -> None:
    for column, value in enumerate(values, start=1):
        put(ws, row, column, value)
        if bold and value is not None:
            ws.cell(row=row, column=column).font = _BOLD


def widths(ws: Worksheet, *sizes: int) -> None:
    for i, size in enumerate(sizes):
        ws.column_dimensions[chr(ord("A") + i)].width = size


def number(value: float) -> str:
    """70.0 → "70", 72.5 → "72.5"."""
    return str(int(value)) if float(value).is_integer() else repr(float(value))


def _span(low, high, suffix: str = "") -> str:
    text = number(low)
    if high is not None and high != low:
        text += f"-{number(high)}"
    return text + suffix


def _brackets(text: str) -> str:
    """Parentheses would end a name or open a note: brackets read the same to the matcher."""
    return " ".join(text.replace("(", "[").replace(")", "]").split())


# --- the template's spellings --------------------------------------------------------------------


def day_cell(session: ExportSession, position: int) -> str:
    """``Lundi · Name``, ``Lundi``, ``Name``, or ``Jour N`` (no name, no weekday)."""
    name = " ".join(session.name.split()) if session.name else ""
    weekday = WEEKDAYS[session.weekday] if session.weekday is not None else None
    if weekday and name:
        return f"{weekday} · {name}"
    return weekday or name or f"Jour {position + 1}"


def exercise_cell(p: ExportPrescription) -> str:
    text = _brackets(p.exercise)
    if p.superset_group is not None:
        label = _brackets("".join(p.superset_group.split()))[:8]
        text += f" (superset {label})" if label else " (superset)"
    note = _brackets(p.note) if p.note else ""
    if note:
        text += f" ({note})"
    return text


def prescription_cell(p: ExportPrescription) -> str:
    if p.reps_min is not None:
        reps = _span(p.reps_min, p.reps_max) + ("+" if p.amrap else "")
    else:
        reps = "AMRAP" if p.amrap else None
    if p.emom_minutes is not None:
        text = f"Emom {p.emom_minutes}'" + (f" x {reps}" if reps else "")
    else:
        text = f"{p.sets} x {reps}" if reps else f"{p.sets} séries"
    if p.per_side:
        text += " par côté"
    if p.percent_min is not None:
        text += f" @ {_span(p.percent_min, p.percent_max, '%')}"
    return text


def load_cell(p: ExportPrescription) -> float | None:
    if p.load_kg is None:
        return None
    return -p.load_kg if p.assisted and p.load_kg else p.load_kg


def rpe_cell(p: ExportPrescription) -> float | str | None:
    if p.rpe_min is None:
        return None
    if p.rpe_max is None or p.rpe_max == p.rpe_min:
        return p.rpe_min
    return _span(p.rpe_min, p.rpe_max)


# --- the workbook --------------------------------------------------------------------------------


def program_workbook(program: ExportProgram) -> bytes:
    wb = Workbook()
    _programme_sheet(wb.active, program)
    for week in program.weeks:
        _week_sheet(wb.create_sheet(f"Semaine {week.number}"), week.number, week)
    if program.attempts:
        _attempt_sheet(wb.create_sheet("Compète"), program.attempts)
    rules_sheet(wb.create_sheet("Règles"))
    out = io.BytesIO()
    wb.save(out)
    return out.getvalue()


def _programme_sheet(ws: Worksheet, program: ExportProgram) -> None:
    ws.title = "Programme"
    fields = [
        ("Nom", program.name),
        ("Compétition", program.competition_name),
        ("Date de compétition", program.competition_date),
        ("Note", program.note),
    ]
    row = 1
    for label, value in fields:
        if value is None or value == "":
            continue
        put(ws, row, 1, label)
        ws.cell(row=row, column=1).font = _BOLD
        put(ws, row, 2, value)
        row += 1
    phases = [(w.number, w.phase) for w in program.weeks if w.phase]
    if phases:
        row += 1
        put_row(ws, row, ("Semaine", "Phase"), bold=True)
        for number_, phase in phases:
            row += 1
            put_row(ws, row, (number_, phase))
    widths(ws, 22, 60)


def _week_sheet(ws: Worksheet, number_: int, week: ExportWeek) -> None:
    put_row(ws, 1, WEEK_HEADER, bold=True)
    ws.freeze_panes = "A2"
    row = 2
    if not week.sessions:
        put(ws, row, 1, number_)
    for position, session in enumerate(week.sessions):
        day = day_cell(session, position)
        if not session.prescriptions:
            put_row(ws, row, (number_, day))
            row += 1
        for p in session.prescriptions:
            put_row(
                ws,
                row,
                (
                    number_,
                    day,
                    p.tag,
                    exercise_cell(p),
                    prescription_cell(p),
                    load_cell(p),
                    rpe_cell(p),
                ),
            )
            row += 1
    widths(ws, 10, 22, 20, 40, 26, 10, 8)


def _attempt_sheet(ws: Worksheet, attempts: list[ExportAttempt]) -> None:
    put_row(ws, 1, ATTEMPT_HEADER, bold=True)
    for i, a in enumerate(attempts, start=2):
        rules = a.rules.strip() if a.rules else None
        put_row(ws, i, (_brackets(a.exercise), a.opener_kg, a.second_kg, a.third_kg, rules or None))
    widths(ws, 30, 10, 10, 10, 50)


RULES = (
    ("Feuille / colonne", "Ce qu'on y écrit"),
    (
        "Programme",
        "Nom, Compétition, Date de compétition (une date), Note. Puis un tableau "
        "Semaine | Phase pour les semaines qui ont une phase.",
    ),
    ("Semaine N", "Une feuille par semaine, une ligne par exercice prescrit, dans l'ordre."),
    ("Semaine", "Le numéro de la semaine (1, 2…)."),
    (
        "Jour",
        "« Lundi · Lourd » (jour de la semaine et nom), « Lundi », « Lourd », ou "
        "« Jour 2 » (ni jour ni nom).",
    ),
    (
        "Upper/Lower/Pullups",
        "Un tag de l'exercice. L'import ajoute les tags, il n'en retire jamais.",
    ),
    (
        "Exercice",
        "Le nom de l'exercice, puis « (superset A) » pour les exercices d'un même "
        "superset, puis une note entre parenthèses.",
    ),
    (
        "Séries x Rep",
        "« 3 x 5 », « 3 x 5-8 », « 3 x 5+ » (AMRAP, au moins 5), « 3 x AMRAP », "
        "« 3 séries » (sans reps), puis « par côté », puis « @ 70% » ou « @ 70-75% » du max de "
        "référence. EMOM : « Emom 10' », « Emom 10' x 3 », avec les mêmes options.",
    ),
    (
        "Charge",
        "La charge en kg : charge ajoutée pour un exercice lesté, négative pour "
        "l'assistance (élastique). « PDC » : poids de corps seul.",
    ),
    ("RPE", "« 8 » ou « 8-9 », de 6 à 10 par demi-points."),
    ("Compète", "Mouvement | Opener | 2e essai | 3e essai | Règle : le plan de tentatives."),
    ("Formules", "Les formules ne sont jamais lues : écrire les valeurs."),
    (
        "Limites",
        "Les séries d'un EMOM viennent de ses minutes (partagées entre les exercices "
        "d'un EMOM en superset). Deux séances d'une semaine écrites avec le même jour n'en font "
        "qu'une. Un nom de séance qui se lit comme un jour (« Lundi », « Jour 2 ») est lu comme "
        "un jour. Les parenthèses dans un nom ou une note deviennent des crochets.",
    ),
)


def rules_sheet(ws: Worksheet) -> None:
    for i, row in enumerate(RULES, start=1):
        put_row(ws, i, row, bold=i == 1)
    widths(ws, 24, 100)


# --- the blank template --------------------------------------------------------------------------


def blank_template() -> ExportProgram:
    """One invented example Week. Every number here is made up."""
    p = ExportPrescription
    return ExportProgram(
        name="Mon programme",
        note="Exemple : remplacer cette semaine par la vôtre.",
        competition_name="Compétition exemple",
        competition_date=date(2030, 6, 1),
        weeks=[
            ExportWeek(
                1,
                phase="Accumulation",
                sessions=[
                    ExportSession(
                        name="Lourd",
                        weekday=0,
                        prescriptions=[
                            p("Squat", 4, tag="Lower", reps_min=5, percent_min=70),
                            p("Dips lestés", 4, tag="Upper", reps_min=6, reps_max=8, rpe_min=8),
                            p(
                                "Tractions lestées",
                                3,
                                tag="Pullups",
                                reps_min=5,
                                amrap=True,
                                percent_min=65,
                                percent_max=70,
                            ),
                        ],
                    ),
                    ExportSession(
                        name="Technique",
                        weekday=3,
                        prescriptions=[
                            p(
                                "Muscle-up",
                                10,
                                tag="Pullups",
                                reps_min=1,
                                emom_minutes=10,
                                note="propre",
                            ),
                            p("Rowing", 3, tag="Pullups", reps_min=10, superset_group="A"),
                            p("Pompes", 3, tag="Upper", amrap=True, superset_group="A"),
                            p("Gainage", 3, tag="Core", note="30 s"),
                        ],
                    ),
                ],
            )
        ],
        attempts=[ExportAttempt("Squat", rules="Opener : une charge sûre.")],
    )


# --- from the database ---------------------------------------------------------------------------


@dataclass
class _Shown:
    name: str
    tag: str | None
    assisted: bool


def _exercises(db: Session, athlete: Athlete, ids: set[uuid.UUID]) -> dict[uuid.UUID, _Shown]:
    """Each id as the Athlete sees it, merges followed to the kept Exercise."""
    shown: dict[uuid.UUID, _Shown] = {}
    for eff in personal.effective_catalog(db, athlete):
        one = _Shown(eff.name, eff.tags[0] if eff.tags else None, eff.load_kind == "assisted")
        shown[eff.id] = one
        for merged in eff.merged_ids:
            shown[uuid.UUID(merged)] = one
    for missing in ids - shown.keys():  # hidden from the catalog since: its stored name
        ex = db.get_one(Exercise, missing)
        shown[missing] = _Shown(ex.name_in(athlete.language), None, ex.load_kind == "assisted")
    return shown


def load_program(db: Session, athlete: Athlete, program_id: uuid.UUID) -> ExportProgram:
    """The Athlete's live Program, ready to write. Another Athlete's is ``NotFound``."""
    program = get_owned(db, Program, program_id, athlete)
    weeks = list(
        db.scalars(
            scoped(select(ProgramWeek), ProgramWeek, athlete)
            .where(ProgramWeek.program_id == program.id)
            .order_by(ProgramWeek.position, ProgramWeek.created_at)
        )
    )
    sessions = list(
        db.scalars(
            scoped(select(ProgramSession), ProgramSession, athlete)
            .where(ProgramSession.week_id.in_([w.id for w in weeks]))
            .order_by(ProgramSession.position, ProgramSession.created_at)
        )
    )
    prescriptions = list(
        db.scalars(
            scoped(select(Prescription), Prescription, athlete)
            .where(Prescription.session_id.in_([s.id for s in sessions]))
            .order_by(Prescription.position, Prescription.created_at)
        )
    )
    attempts = list(
        db.scalars(
            scoped(select(AttemptPlan), AttemptPlan, athlete)
            .where(AttemptPlan.program_id == program.id)
            .order_by(AttemptPlan.position, AttemptPlan.created_at)
        )
    )
    ids = {p.exercise_id for p in prescriptions} | {a.exercise_id for a in attempts}
    shown = _exercises(db, athlete, ids)

    by_session: dict[uuid.UUID, list[ExportPrescription]] = {}
    for p in prescriptions:
        ex = shown[p.exercise_id]
        by_session.setdefault(p.session_id, []).append(
            ExportPrescription(
                exercise=ex.name,
                tag=ex.tag,
                assisted=ex.assisted,
                sets=p.sets,
                reps_min=p.reps_min,
                reps_max=p.reps_max,
                amrap=p.amrap,
                per_side=p.per_side,
                percent_min=p.percent_min,
                percent_max=p.percent_max,
                rpe_min=p.rpe_min,
                rpe_max=p.rpe_max,
                load_kg=p.load_kg,
                emom_minutes=p.emom_minutes,
                superset_group=p.superset_group,
                note=p.note,
            )
        )
    by_week: dict[uuid.UUID, list[ExportSession]] = {}
    for s in sessions:
        by_week.setdefault(s.week_id, []).append(
            ExportSession(s.name, s.weekday, by_session.get(s.id, []))
        )
    # A Week is numbered by its position; two Weeks on one position share its sheet.
    numbered: dict[int, ExportWeek] = {}
    for w in weeks:
        week = numbered.setdefault(w.position, ExportWeek(w.position + 1, w.phase))
        week.phase = week.phase or w.phase
        week.sessions += by_week.get(w.id, [])
    return ExportProgram(
        name=program.name,
        note=program.note,
        competition_name=program.competition_name,
        competition_date=program.competition_date,
        weeks=list(numbered.values()),
        attempts=[
            ExportAttempt(
                shown[a.exercise_id].name,
                a.opener_kg,
                a.second_kg,
                a.third_kg,
                a.rules,
            )
            for a in attempts
        ],
    )
