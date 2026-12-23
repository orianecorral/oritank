"""A coach's block sheet. The layout is real; every name, load and note here is invented."""

import pytest

from oritank.programs.importer import read_workbook
from tests.import_fixtures import workbook

HEADER = [
    None,
    "Mouvement",
    "REPOS",
    "Exercice",
    "séries",
    "répétitions",
    "intensité",
    "charge",
    "RPE",
    "Notes",
]


def session(title, *rows):
    return [[None, title, *[None] * 6, "Évaluation charge interne"], HEADER, *rows]


def block(*rows):
    return read_workbook(workbook(("BLOC1", list(rows))), "Mon bloc.xlsx")


def one(*cells):
    draft = block([None, "BLOC 1 - Semaine 1"], *session("Séance 1", [None, "SQ", *cells]))
    return draft.weeks[0].sessions[0].rows[0], [i.code for i in draft.issues]


def test_weeks_sessions_and_rows():
    draft = block(
        [None, "MOUVEMENT", "PERFS", "Objectif du bloc 1 :"],
        [None, "SQUAT", 61.0],
        [None, "TOTAL", "=SUM(C2:C2)"],
        [],
        [None, "BLOC 1 - TRANSITION"],
        [],
        *session(
            "Séance 1 - SQ 1 / DIPS 2",
            ["TRANSITION", "SQ", "3 min", "SQUAT", 4.0, 3.0, "RPE6,5", 41.0, "@7", "Lent\nen bas"],
            [None, "RENFO", "2 min", "CURL", 3.0, "8-10", "RPE7-8", "RPE7-8", "à noter"],
        ),
        [None, "REPOS"],
        *session(
            "Séance 2", [None, "RENFO", "1 min", "PLANCHE", 3.0, "40sec", "-", "-", "à noter"]
        ),
        [],
        ["Comment s'est passée la semaine ?"],
        ["As-tu aimé ?", None, "Des douleurs ?", None, "Récupération ?"],
        [],
        [None, "BLOC 1 - Semaine 1"],
        *session("Séance 1", ["Semaine 1", "SQ", "3 min", "SQUAT", 5.0, 2.0, "75%", 43.5]),
    )
    assert draft.name == "Mon bloc"
    assert [(w.number, w.phase) for w in draft.weeks] == [
        (1, "TRANSITION"),
        (2, "BLOC 1 - Semaine 1"),
    ]
    first, second = draft.weeks[0].sessions
    assert (first.label, second.label) == ("SQ 1 / DIPS 2", None)
    squat, curl = first.rows
    assert (squat.exercise, squat.sets, squat.reps_min, squat.load_kg) == ("SQUAT", 4, 3, 41)
    assert (squat.rpe_min, squat.tag) == (6.5, None)  # the target, not the RPE felt
    assert squat.note == "Lent\nen bas · Repos: 3 min · RPE ressenti: @7"
    assert (curl.reps_min, curl.reps_max, curl.rpe_min, curl.rpe_max) == (8, 10, 7, 8)
    assert (curl.load_kg, curl.note) == (None, "Repos: 2 min")
    plank = second.rows[0]
    assert (plank.sets, plank.reps_min, plank.rpe_min, plank.load_kg) == (3, None, None, None)
    assert plank.note == "40sec · Repos: 1 min"
    assert draft.weeks[1].sessions[0].rows[0].percent_min == 75
    # What surrounds the tables is reported, one line per stretch; the rest day is not.
    assert [(i.code, i.row) for i in draft.issues] == [
        ("formula", 3),
        ("ignored_cell", 1),
        ("ignored_cell", 16),
    ]


def test_weeks_whose_number_is_their_place_need_no_phase_and_go_on_across_sheets():
    squat = [None, "SQ", None, "SQUAT", 3.0, 5.0]
    sheets = [
        (
            f"BLOC{b}",
            [
                r
                for w in (1, 2)
                for r in [[None, f"BLOC {b} - Semaine {w}"], *session("Séance 1", squat)]
            ],
        )
        for b in (1, 2)
    ]
    draft = read_workbook(workbook(*sheets), "x.xlsx")
    assert [(w.number, w.phase) for w in draft.weeks] == [
        (1, None),
        (2, None),
        (3, "BLOC 2 - Semaine 1"),
        (4, "BLOC 2 - Semaine 2"),
    ]


def test_a_session_before_any_week_title_takes_the_sheet_name():
    draft = block(*session("Séance 1", [None, "SQ", None, "SQUAT", 3.0, 5.0]))
    assert [(w.number, w.phase) for w in draft.weeks] == [(1, "BLOC1")]


@pytest.mark.parametrize("load", ["EL+30", "-30", "élastique"])
def test_band_help_stays_a_note_and_never_becomes_added_weight(load):
    row, issues = one(None, "MUSCLE-UP", 5.0, 1.0, "RPE7", load)
    assert (row.load_kg, row.note, issues) == (None, f"charge: {load}", ["unparsed_load"])


def test_cells_that_cannot_be_read_are_flagged_and_kept():
    row, issues = one(None, "SQUAT", 3.0, "beaucoup", "à fond", "RPE9")
    assert issues == ["unparsed_prescription", "unparsed_rpe", "unparsed_load"]
    assert row.sets == 1
    assert row.note == "séries: 3 x beaucoup · intensité: à fond · charge: RPE9"


def test_a_load_that_names_another_rpe_is_flagged():
    row, issues = one(None, "SQUAT", 3.0, 5.0, "RPE7", "RPE9")
    assert (row.rpe_min, row.load_kg, issues) == (7, None, ["unparsed_load"])


def test_sets_without_reps_and_missing_sets():
    row, issues = one(None, "SQUAT", 3.0)
    assert (row.sets, row.reps_min, issues) == (3, None, [])
    row, issues = one(None, "SQUAT")
    assert (row.sets, issues) == (1, ["missing_prescription"])


def test_a_row_with_sets_but_no_exercise_is_flagged():
    draft = block(
        [None, "BLOC 1 - Semaine 1"], *session("Séance 1", [None, "SQ", None, None, 3.0, 5.0])
    )
    assert [i.code for i in draft.issues] == ["missing_exercise"]
    assert draft.weeks[0].sessions[0].rows == []


@pytest.mark.parametrize(
    "title",
    ["BLOC 1 Semaine 3", "Semaine 3 - DELOAD", "SEMAINE N°3", "BLOC 1 - Semaine 3 (deload)"],
)
def test_a_week_still_being_written_is_read_however_it_is_titled(title):
    squat = [None, "SQ", None, "SQUAT", 3.0, 5.0]
    draft = block(
        [None, "BLOC 1 - Semaine 1"],
        *session("Séance 1", squat),
        *session("Séance 2", squat),
        [None, title],
        *session("Séance 1", squat, [None, "SQ"]),
        *session("Séance 2"),
    )
    assert [[len(s.rows) for s in w.sessions] for w in draft.weeks] == [[1, 1], [1, 0]]


def test_a_week_without_its_title_is_not_added_to_the_one_before():
    squat = [None, "SQ", None, "SQUAT", 3.0, 5.0]
    draft = block(
        [None, "BLOC 1 - TRANSITION"],
        *session("Séance 1", squat),
        *session("Séance 2", squat),
        *session("Séance 1", squat),
    )
    assert [(w.number, w.phase, len(w.sessions)) for w in draft.weeks] == [
        (1, "TRANSITION", 2),
        (2, None, 1),
    ]
