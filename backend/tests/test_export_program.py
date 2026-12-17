"""Program Export (#35): the template writer, and the round trip through the #34 importer.

Every name and number here is invented.
"""

import io
from dataclasses import replace
from datetime import date

import pytest
from openpyxl import load_workbook

from oritank.programs.exporter import (
    ExportAttempt,
    ExportPrescription,
    ExportProgram,
    ExportSession,
    ExportWeek,
    blank_template,
    day_cell,
    exercise_cell,
    load_cell,
    number,
    prescription_cell,
    program_workbook,
    rpe_cell,
)
from oritank.programs.importer import Draft, read_workbook

P = ExportPrescription


def back(draft: Draft) -> ExportProgram:
    """The draft in the writer's own terms, for comparing."""
    return ExportProgram(
        name=draft.name,
        note=draft.note,
        competition_name=draft.competition_name,
        competition_date=draft.competition_date,
        weeks=[
            ExportWeek(
                w.number,
                w.phase,
                [
                    ExportSession(
                        " · ".join(x for x in (s.label, s.rest) if x) or None,
                        s.weekday,
                        [
                            P(
                                exercise=r.exercise,
                                sets=r.sets,
                                tag=r.tag,
                                reps_min=r.reps_min,
                                reps_max=r.reps_max,
                                amrap=r.amrap,
                                per_side=r.per_side,
                                percent_min=r.percent_min,
                                percent_max=r.percent_max,
                                rpe_min=r.rpe_min,
                                rpe_max=r.rpe_max,
                                load_kg=r.load_kg,
                                emom_minutes=r.emom_minutes,
                                superset_group=r.superset_group,
                                note=r.note,
                            )
                            for r in s.rows
                        ],
                    )
                    for s in w.sessions
                ],
            )
            for w in draft.weeks
        ],
        attempts=[
            ExportAttempt(a.exercise, a.opener_kg, a.second_kg, a.third_kg, a.rules)
            for a in draft.attempts
        ],
    )


def unassisted(program: ExportProgram) -> ExportProgram:
    """``assisted`` is how a load is written, not read back: the draft has none."""
    for w in program.weeks:
        for s in w.sessions:
            s.prescriptions = [replace(p, assisted=False) for p in s.prescriptions]
    return program


def round_trip(program: ExportProgram) -> Draft:
    return read_workbook(program_workbook(program), "export.xlsx")


def every_form() -> ExportProgram:
    return ExportProgram(
        name="Bloc exemple",
        note="Ligne une\nLigne deux",
        competition_name="Open exemple",
        competition_date=date(2031, 3, 14),
        weeks=[
            ExportWeek(
                1,
                "Accumulation",
                [
                    ExportSession(
                        "Lourd",
                        0,
                        [
                            P("Squat", 3, tag="Lower", reps_min=5, percent_min=70),
                            P("Squat", 3, reps_min=5, reps_max=8, percent_min=70, percent_max=72.5),
                            P("Dips", 4, tag="Upper", reps_min=6, amrap=True, load_kg=12.5),
                            P("Dips", 2, reps_min=3, reps_max=5, amrap=True, rpe_min=8),
                            P("Tractions", 3, amrap=True, rpe_min=8, rpe_max=9.5),
                            P("Gainage", 3, note="30 s"),
                            P("Fentes", 3, reps_min=8, per_side=True, percent_min=50),
                            P("Pompes", 2, reps_min=0),
                        ],
                    ),
                    ExportSession(
                        None,
                        2,
                        [
                            P("Muscle-up", 10, reps_min=1, emom_minutes=10),
                            P("Muscle-up", 6, emom_minutes=6, reps_min=2, reps_max=3, amrap=True),
                            P("Muscle-up", 8, emom_minutes=8, amrap=True, percent_min=60),
                            P("Muscle-up", 4, emom_minutes=4, per_side=True, rpe_min=7),
                            P("Muscle-up", 5, emom_minutes=5),
                        ],
                    ),
                    ExportSession("Technique", None, []),
                    ExportSession(None, None, [P("Rowing", 3, reps_min=10, note="lent")]),
                ],
            ),
            ExportWeek(
                2,
                None,
                [
                    ExportSession(
                        "Supersets",
                        4,
                        [
                            P("Rowing", 3, reps_min=10, superset_group="B"),
                            P("Curl", 3, reps_min=12, superset_group="C"),
                            P("Dips", 3, reps_min=8, superset_group="B"),
                            P("Pompes", 3, amrap=True, superset_group="C"),
                            P("Gainage", 3, superset_group="solo"),
                            P("Muscle-up", 5, reps_min=1, emom_minutes=10, superset_group="E"),
                            P("Dips", 5, reps_min=5, emom_minutes=10, superset_group="E"),
                        ],
                    ),
                    ExportSession(
                        None,
                        None,
                        [P("Tractions assistées", 3, reps_min=5, load_kg=15, assisted=True)],
                    ),
                ],
            ),
            ExportWeek(3, "Deload"),
            ExportWeek(5, None, [ExportSession("Test", 6, [P("Squat", 1, reps_min=1)])]),
        ],
        attempts=[
            ExportAttempt("Squat", 100, 105, 107.5, "Opener sûr\nTroisième selon le jour"),
            ExportAttempt("Dips", None, 20, None, None),
        ],
    )


def test_export_then_import_gives_the_same_program():
    program = every_form()
    draft = round_trip(program)
    assert draft.issues == []
    assert back(draft) == unassisted(every_form())


def test_the_blank_template_imports_cleanly_and_is_its_own_round_trip():
    draft = round_trip(blank_template())
    assert draft.issues == []
    assert back(draft) == unassisted(blank_template())
    assert draft.name == "Mon programme"
    assert len(draft.weeks) == 1


def test_sheets_and_header():
    wb = load_workbook(io.BytesIO(program_workbook(every_form())))
    assert wb.sheetnames == [
        "Programme",
        "Semaine 1",
        "Semaine 2",
        "Semaine 3",
        "Semaine 5",
        "Compète",
        "Règles",
    ]
    header = [c.value for c in wb["Semaine 1"][1]]
    assert header == [
        "Semaine",
        "Jour",
        "Upper/Lower/Pullups",
        "Exercice",
        "Séries x Rep",
        "Charge",
        "RPE",
    ]
    assert wb["Programme"]["B3"].value.date() == date(2031, 3, 14)


def test_no_attempt_sheet_without_attempt_plans():
    wb = load_workbook(io.BytesIO(program_workbook(ExportProgram("Vide"))))
    assert wb.sheetnames == ["Programme", "Règles"]
    draft = read_workbook(program_workbook(ExportProgram("Vide")), "x.xlsx")
    assert draft.name == "Vide"
    assert [i.code for i in draft.issues] == ["no_weeks"]


@pytest.mark.parametrize(
    ("session", "position", "cell"),
    [
        (ExportSession("Lourd", 0), 0, "Lundi · Lourd"),
        (ExportSession(None, 6), 0, "Dimanche"),
        (ExportSession("  Upper   A ", None), 0, "Upper A"),
        (ExportSession(None, None), 2, "Jour 3"),
        (ExportSession("", None), 0, "Jour 1"),
    ],
)
def test_day_cell(session, position, cell):
    assert day_cell(session, position) == cell


@pytest.mark.parametrize(
    ("prescription", "cell"),
    [
        (P("Squat", 3, reps_min=5), "3 x 5"),
        (P("Squat", 3, reps_min=5, reps_max=5), "3 x 5"),
        (P("Squat", 3, reps_min=5, reps_max=8, amrap=True), "3 x 5-8+"),
        (P("Squat", 3, amrap=True), "3 x AMRAP"),
        (P("Squat", 3), "3 séries"),
        (
            P("Squat", 3, reps_min=5, per_side=True, percent_min=70, percent_max=75),
            "3 x 5 par côté @ 70-75%",
        ),
        (P("MU", 10, emom_minutes=10), "Emom 10'"),
        (P("MU", 10, emom_minutes=10, amrap=True), "Emom 10' x AMRAP"),
        (P("MU", 10, emom_minutes=10, reps_min=2, per_side=True), "Emom 10' x 2 par côté"),
    ],
)
def test_prescription_cell(prescription, cell):
    assert prescription_cell(prescription) == cell


def test_exercise_cell_turns_parentheses_into_brackets():
    p = P("Squat (pause)", 3, superset_group="A B(", note="lent (3 s)\n  en bas")
    assert exercise_cell(p) == "Squat [pause] (superset AB[) (lent [3 s] en bas)"
    assert exercise_cell(P("Squat", 3, superset_group="  ")) == "Squat (superset)"


def test_load_and_rpe_cells():
    assert load_cell(P("Tractions", 1, load_kg=15, assisted=True)) == -15
    assert load_cell(P("Tractions", 1, load_kg=0, assisted=True)) == 0
    assert load_cell(P("Squat", 1)) is None
    assert rpe_cell(P("Squat", 1, rpe_min=8)) == 8
    assert rpe_cell(P("Squat", 1, rpe_min=8, rpe_max=8)) == 8
    assert rpe_cell(P("Squat", 1, rpe_min=8, rpe_max=9.5)) == "8-9.5"
    assert number(72.5) == "72.5"
    assert number(70.0) == "70"


DANGEROUS = ["=1+1", "=cmd|' /C calc'!A0", "+1+1", "-2+3", "@SUM"]


@pytest.mark.parametrize("text", DANGEROUS)
def test_text_that_starts_like_a_formula_stays_text(text):
    program = ExportProgram(
        name=text,
        note=text,
        competition_name=text,
        weeks=[
            ExportWeek(
                1,
                text,
                [ExportSession(text, None, [P("Squat", 3, reps_min=5, tag=text, note=text)])],
            )
        ],
        attempts=[ExportAttempt("Squat", 100, None, None, text)],
    )
    data = program_workbook(program)
    wb = load_workbook(io.BytesIO(data))
    texts = [
        c
        for ws in wb.worksheets
        if ws.title != "Règles"
        for row in ws.iter_rows()
        for c in row
        if isinstance(c.value, str) and c.value.startswith(("=", "+", "-", "@"))
    ]
    assert len(texts) >= 7
    for c in texts:
        assert c.data_type == "s"
        assert c.quotePrefix
    draft = read_workbook(data, "x.xlsx")
    assert [i.code for i in draft.issues] == []
    assert draft.name == text
    assert draft.note == text
    assert draft.competition_name == text
    assert draft.weeks[0].phase == text
    session = draft.weeks[0].sessions[0]
    assert session.label == text
    assert session.rows[0].tag == text
    assert session.rows[0].note == text
    assert draft.attempts[0].rules == text
