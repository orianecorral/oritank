"""Reading whole workbooks into a Program draft (#34): the three layouts, the side sheets, and
every flag the review screen shows. The fixtures are generated (tests/import_fixtures.py)."""

from datetime import date, datetime

import pytest

from oritank.programs.importer import ImportRefused, read_workbook
from tests.import_fixtures import (
    WEEK_HEADER,
    layout_a_workbook,
    layout_b_workbook,
    template_workbook,
    workbook,
)


def rows_of(draft):
    return [r for w in draft.weeks for s in w.sessions for r in s.rows]


def codes(draft):
    return [(i.code, i.sheet, i.row) for i in draft.issues]


# --- the standard template ---------------------------------------------------------------------


def test_template_reads_programme_weeks_and_attempts():
    draft = read_workbook(template_workbook(), "bloc.xlsx")
    assert draft.name == "Bloc test"
    assert draft.competition_name == "Open de test"
    assert draft.competition_date == date(2027, 3, 6)
    assert draft.note == "Date de début: 2027-01-04\nFédération: Fédé test"
    assert [(w.number, w.phase) for w in draft.weeks] == [(1, "build"), (2, "peak")]
    # "Jour N" is only the Session's number (#35): no label, one Session per written day.
    assert [[s.label for s in w.sessions] for w in draft.weeks] == [[None, None], [None]]
    assert draft.issues == []

    squat, dips, row, curl, mu, lunge, pull = draft.weeks[0].sessions[0].rows + (
        draft.weeks[0].sessions[1].rows
    )
    assert (squat.exercise, squat.tag, squat.sets, squat.reps_min, squat.percent_min) == (
        "Back Squat",
        "Lower",
        4,
        5,
        70,
    )
    assert (squat.load_kg, squat.rpe_min, squat.rpe_max) == (115, 7, None)
    assert (squat.sheet, squat.row) == ("Semaine 1", 2)
    assert (dips.reps_min, dips.reps_max, dips.rpe_min, dips.rpe_max) == (6, 8, 7, 8)
    assert (row.superset_group, curl.superset_group, row.exercise) == ("A", "A", "Rowing")
    assert (mu.emom_minutes, mu.sets, mu.reps_min, mu.load_kg) == (6, 6, 2, 0)
    assert (lunge.per_side, lunge.load_kg) == (True, 12.5)
    assert (pull.exercise, pull.note) == ("Traction lestée", "pause 2s")

    band = draft.weeks[1].sessions[0].rows[1]
    assert (band.exercise, band.load_kg) == ("Muscle-up", 10)
    amrap = draft.weeks[1].sessions[0].rows[2]
    assert (amrap.amrap, amrap.reps_min) == (True, None)

    assert [
        (a.exercise, a.opener_kg, a.second_kg, a.third_kg, a.rules) for a in draft.attempts
    ] == [
        ("Back Squat", 150, 157.5, 162.5, "3e si le 2e est rapide"),
        ("Dips lestés", 20, 22.5, None, "3e essai: 25 ou rien\njamais un max"),
    ]


def test_programme_without_a_name_falls_back_to_the_file_name():
    data = workbook(("Semaine 1", [WEEK_HEADER, ["Semaine 1", "Jour 1", None, "Squat", "3 x 5"]]))
    assert read_workbook(data, "C:\\x\\Mon bloc.xlsx").name == "Mon bloc"
    assert read_workbook(data, "").name == "Programme"


def test_programme_unknown_labels_and_bad_dates_are_flagged():
    data = workbook(
        ("Programme", [["Nom", "B"], ["Couleur", "bleu"], ["Date de compétition", "demain"]]),
        ("Semaine 1", [WEEK_HEADER, ["Semaine 1", "Jour 1", None, "Squat", "3 x 5"]]),
    )
    draft = read_workbook(data, "x.xlsx")
    assert codes(draft) == [("ignored_cell", "Programme", 2), ("ignored_cell", "Programme", 3)]
    assert draft.competition_date is None


# --- layout A: one long sheet ------------------------------------------------------------------


def test_layout_a_stacked_weeks_and_rpe_in_the_cell():
    draft = read_workbook(layout_a_workbook(), "Gym.xlsx")
    assert draft.name == "Gym"
    assert [w.number for w in draft.weeks] == [1, 2]
    assert [[s.label for s in w.sessions] for w in draft.weeks] == [[None, None], [None]]
    squat, goblet, pull, lunge, push, squat2, pull2, pause = rows_of(draft)
    assert (squat.exercise, squat.percent_min, squat.percent_max, squat.load_kg) == (
        "Back Squat",
        64,
        69,
        110,
    )
    assert goblet.exercise == "Goblet Squat"
    assert (pull.rpe_min, pull.load_kg) == (7, 21.25)
    assert lunge.per_side and lunge.exercise == "Fente marchée"
    assert (push.amrap, push.note) == (True, "1 rep avant échec")
    assert (squat2.sets, squat2.reps_min, squat2.percent_min) == (1, 1, 95)
    assert (pull2.rpe_min, pull2.rpe_max) == (6, 7)
    # "4 ou 5" is not a load: kept in the note and flagged, never dropped.
    assert (pause.load_kg, pause.note) == (None, "3 secondes en bas · Charge: 4 ou 5")
    assert codes(draft) == [("unparsed_load", "Sheet1", 11)]
    assert draft.issues[0].text == "4 ou 5"
    assert draft.issues[0].column == "Charge"


# --- layout B: a sheet per Week, a meet sheet --------------------------------------------------


def test_layout_b_weeks_emoms_bands_supersets_and_rest_days():
    draft = read_workbook(layout_b_workbook(), "split.xlsx")
    assert [w.number for w in draft.weeks] == [2, 3]
    week2, week3 = draft.weeks
    assert [s.label for s in week2.sessions] == [None, None, None]
    emom, band, dips = week2.sessions[0].rows
    assert (emom.emom_minutes, emom.sets, emom.reps_min, emom.load_kg) == (7, 7, None, 0)
    assert (band.sets, band.reps_min, band.load_kg) == (2, 4, 20)
    assert (dips.rpe_min, dips.rpe_max) == (7, 8)
    _cu, lat, curl = week2.sessions[1].rows
    assert (lat.superset_group, curl.superset_group) == ("A", "A")
    # Two EMOM rows marked (superset) alternate minutes: each gets half of them.
    mu, dips_emom = week2.sessions[2].rows
    assert (mu.superset_group, dips_emom.superset_group) == ("A", "A")
    assert (mu.sets, mu.emom_minutes, mu.reps_min, dips_emom.sets) == (5, 10, 1, 5)

    monday, tuesday, wednesday = week3.sessions
    assert [(s.label, s.weekday) for s in week3.sessions] == [(None, 0), (None, 1), (None, 2)]
    assert (monday.rows[0].exercise, monday.rows[0].note) == ("Squat", "opener")
    orphan = monday.rows[1]
    assert orphan.superset_group is None
    # A row without an Exercise is the day's own label: a rest day.
    assert (tuesday.rest, tuesday.rows) == ("Repos", [])
    assert wednesday.rows[0].note == "single"
    assert codes(draft) == [("orphan_superset", "Week 3", 4)]

    assert [
        (a.exercise, a.opener_kg, a.second_kg, a.third_kg, a.rules) for a in draft.attempts
    ] == [
        ("Muscle-up lesté", 12.5, 15, None, "3e essai: 17,5 ou rien\n+2,5 max par séance"),
        ("Dips Lestes", 45, 50, 52.5, None),
    ]


# --- flags ---------------------------------------------------------------------------------------


def sheet(*rows):
    return workbook(("Semaine 1", [WEEK_HEADER, *rows]))


def test_unreadable_prescription_is_kept_with_one_set_and_its_text():
    draft = read_workbook(sheet([1, "Jour 1", None, "Squat", "3 sets lourds", 50]), "x.xlsx")
    [row] = rows_of(draft)
    assert (row.sets, row.reps_min, row.load_kg, row.note) == (
        1,
        None,
        50,
        "Séries x Rep: 3 sets lourds",
    )
    assert codes(draft) == [("unparsed_prescription", "Semaine 1", 2)]


def test_missing_prescription_is_kept_with_one_set():
    draft = read_workbook(sheet([1, "Jour 1", None, "Squat", None, 50]), "x.xlsx")
    [row] = rows_of(draft)
    assert (row.sets, row.note) == (1, None)
    assert codes(draft) == [("missing_prescription", "Semaine 1", 2)]


def test_rpe_column_wins_over_the_cell_and_disagreement_is_flagged():
    draft = read_workbook(
        sheet(
            [1, "Jour 1", None, "Squat", "4 x 6 @ RPE 8", None, "7"],
            [1, "Jour 1", None, "Bench", "4 x 6 @ RPE 8", None, "8"],
        ),
        "x.xlsx",
    )
    squat, bench = rows_of(draft)
    assert (squat.rpe_min, bench.rpe_min) == (7, 8)
    assert codes(draft) == [("rpe_conflict", "Semaine 1", 2)]


def test_unreadable_rpe_is_flagged_and_kept():
    draft = read_workbook(sheet([1, "Jour 1", None, "Squat", "3 x 5", None, "facile"]), "x.xlsx")
    [row] = rows_of(draft)
    assert (row.rpe_min, row.note) == (None, "RPE: facile")
    assert codes(draft) == [("unparsed_rpe", "Semaine 1", 2)]


def test_charge_wins_over_a_band_written_in_the_cell():
    draft = read_workbook(sheet([1, "Jour 1", None, "MU", "-20kg 2x4", -15]), "x.xlsx")
    assert rows_of(draft)[0].load_kg == 15


def test_prescription_without_exercise_is_flagged():
    draft = read_workbook(sheet([1, "Jour 1", "Upper", "(superset)", "3 x 5"]), "x.xlsx")
    assert rows_of(draft) == []
    assert codes(draft) == [("missing_exercise", "Semaine 1", 2)]
    assert draft.issues[0].text == "(superset) · 3 x 5"


def test_formula_cells_are_flagged_not_read():
    draft = read_workbook(
        sheet(
            [1, "Jour 1", None, "Squat", "3 x 5", "=B3*0.8"], [1, "Jour 1", None, "=A1", "3 x 5"]
        ),
        "x.xlsx",
    )
    [row] = rows_of(draft)
    assert row.load_kg is None
    assert codes(draft) == [("formula", "Semaine 1", 2), ("formula", "Semaine 1", 3)]
    assert draft.issues[0].text == "=B3*0.8"


def test_cells_in_unknown_columns_and_unknown_sheets_are_flagged():
    data = workbook(
        (
            "Semaine 1",
            [[*WEEK_HEADER, "Notes"], [1, "Jour 1", None, "Squat", "3 x 5", None, None, "rien"]],
        ),
        ("Brouillon", [["idées"]]),
        ("Vide", []),
    )
    draft = read_workbook(data, "x.xlsx")
    assert codes(draft) == [("ignored_cell", "Semaine 1", 2), ("ignored_sheet", "Brouillon", None)]


def test_week_comes_from_the_sheet_name_or_the_row_above():
    data = workbook(
        (
            "Semaine 4",
            [
                WEEK_HEADER,
                [None, "Jour 1", None, "Squat", "3 x 5"],
                [None, None, None, "Bench", "3 x 5"],
            ],
        )
    )
    draft = read_workbook(data, "x.xlsx")
    [week] = draft.weeks
    assert week.number == 4
    assert [r.exercise for r in week.sessions[0].rows] == ["Squat", "Bench"]


def test_rows_without_a_week_are_flagged():
    draft = read_workbook(
        workbook(("Plan", [WEEK_HEADER, ["Bloc", "Jour 1", None, "Squat", "3 x 5"]])), "x.xlsx"
    )
    assert draft.weeks == []
    assert codes(draft) == [("missing_week", "Plan", 2), ("no_weeks", None, None)]


def test_a_day_without_label_is_day_one():
    draft = read_workbook(sheet([1, None, None, "Squat", "3 x 5"]), "x.xlsx")
    [session] = draft.weeks[0].sessions
    assert (session.label, session.weekday) == (None, None)


def test_english_headers_are_accepted():
    header = ["Week", "Day", "Tag", "Exercise", "Sets x Reps", "Load", "RPE"]
    draft = read_workbook(
        workbook(("Week 1", [header, ["Week 1", "Monday", "Lower", "Squat", "3 x 5", 60, 8]])), "x"
    )
    [row] = rows_of(draft)
    assert (row.exercise, row.load_kg, row.rpe_min, draft.weeks[0].sessions[0].weekday) == (
        "Squat",
        60,
        8,
        0,
    )


def test_a_workbook_with_no_week_table_has_no_weeks():
    draft = read_workbook(workbook(("Notes", [["rien"]])), "x.xlsx")
    assert codes(draft) == [("ignored_sheet", "Notes", None), ("no_weeks", None, None)]


def test_attempt_rows_without_a_lift_are_flagged_and_text_attempts_kept():
    data = workbook(
        ("Semaine 1", [WEEK_HEADER, [1, "Jour 1", None, "Squat", "3 x 5"]]),
        (
            "Compète",
            [
                ["Lift", "Opener", "Second", "Third", "Rule"],
                [None, 1],
                ["Squat (opener)", "lourd", None, None, None],
            ],
        ),
    )
    draft = read_workbook(data, "x.xlsx")
    assert [(a.exercise, a.opener_kg, a.rules) for a in draft.attempts] == [
        ("Squat", None, "opener\nOpener: lourd")
    ]
    assert codes(draft) == [("missing_exercise", "Compète", 2)]


@pytest.mark.parametrize("data", [b"", b"not a zip", b"PK\x03\x04garbage"])
def test_not_an_xlsx_is_refused(data):
    with pytest.raises(ImportRefused) as exc:
        read_workbook(data, "x.xlsx")
    assert exc.value.code == "not_xlsx"


# --- odd cells (coverage pass) -----------------------------------------------------------------


def test_programme_dates_as_datetimes_or_day_month_year_text():
    draft = read_workbook(
        workbook(
            (
                "Programme",
                [
                    ["Date de compétition", datetime(2027, 6, 5, 9, 30)],
                    ["Date de début", "04/01/2027"],
                    ["Notes", "  Bloc inventé  "],
                ],
            ),
            ("Semaine 1", [WEEK_HEADER, [1, "Jour 1", None, "Squat", "3 x 5"]]),
        ),
        "x.xlsx",
    )
    assert draft.competition_date == date(2027, 6, 5)
    assert draft.note == "Date de début: 2027-01-04\nBloc inventé"
    assert draft.issues == []


def test_an_impossible_programme_date_is_flagged_and_kept_out():
    draft = read_workbook(
        workbook(
            ("Programme", [["Date de compétition", "31/02/2027"], ["Date de début", "2027-13-01"]]),
            ("Semaine 1", [WEEK_HEADER, [1, "Jour 1", None, "Squat", "3 x 5"]]),
        ),
        "x.xlsx",
    )
    assert draft.competition_date is None
    assert codes(draft) == [("ignored_cell", "Programme", 1)]
    assert draft.note == "Date de début: 2027-13-01"


def test_programme_formulas_and_stray_phase_rows_are_flagged():
    draft = read_workbook(
        workbook(
            (
                "Programme",
                [["Nom", "=A1"], ["Semaine", "Phase"], [1, "build"], ["Note libre", None]],
            ),
            ("Semaine 1", [WEEK_HEADER, [1, "Jour 1", None, "Squat", "3 x 5"]]),
        ),
        "x.xlsx",
    )
    assert codes(draft) == [("formula", "Programme", 1), ("ignored_cell", "Programme", 4)]
    assert draft.weeks[0].phase == "build"


def test_a_week_table_without_any_week_number_flags_its_rows():
    header = [h for h in WEEK_HEADER if h != "Semaine"]
    draft = read_workbook(
        workbook(("Plan", [header, ["Jour 1", None, "Squat", "3 x 5"]])), "x.xlsx"
    )
    assert ("missing_week", "Plan", 2) in codes(draft)
    assert draft.weeks == []


def test_a_sheet_that_fails_while_read_is_refused(monkeypatch):
    from oritank.programs import importer

    def broken(ws):
        raise ValueError("bad cell")

    monkeypatch.setattr(importer, "_cells", broken)
    with pytest.raises(ImportRefused) as exc:
        read_workbook(template_workbook(), "x.xlsx")
    assert exc.value.code == "not_xlsx"


# --- additions for the export round trip (#35) ---------------------------------------------------


def test_labelled_supersets_keep_their_label_wherever_their_rows_sit():
    draft = read_workbook(
        sheet(
            [1, "Jour 1", None, "Rowing (superset B)", "3 x 10"],
            [1, "Jour 1", None, "Curl (superset C)", "3 x 12"],
            [1, "Jour 1", None, "Dips (superset B)", "3 x 8"],
            [1, "Jour 1", None, "Pompes (superset C)", "3 x 15"],
            [1, "Jour 1", None, "Gainage (superset solo)", "3 x 30"],
        ),
        "x.xlsx",
    )
    groups = [(r.exercise, r.superset_group) for r in rows_of(draft)]
    assert groups == [
        ("Rowing", "B"),
        ("Curl", "C"),
        ("Dips", "B"),
        ("Pompes", "C"),
        ("Gainage", "solo"),
    ]
    # A label is the Athlete's intent: a group of one is not an orphan.
    assert draft.issues == []


def test_bare_supersets_take_letters_the_labelled_ones_do_not_use():
    draft = read_workbook(
        sheet(
            [1, "Jour 1", None, "Rowing (superset A)", "3 x 10"],
            [1, "Jour 1", None, "Curl (superset A)", "3 x 12"],
            [1, "Jour 1", None, "Dips (superset)", "3 x 8"],
            [1, "Jour 1", None, "Pompes (superset)", "3 x 15"],
        ),
        "x.xlsx",
    )
    assert [r.superset_group for r in rows_of(draft)] == ["A", "A", "B", "B"]


def test_a_labelled_emom_superset_shares_its_minutes():
    draft = read_workbook(
        sheet(
            [1, "Jour 1", None, "MU (superset E)", "Emom 9' x 1"],
            [1, "Jour 1", None, "Dips (superset E)", "Emom 9' x 5"],
        ),
        "x.xlsx",
    )
    assert [(r.sets, r.emom_minutes) for r in rows_of(draft)] == [(5, 9), (5, 9)]


def test_sessions_are_the_days_as_written():
    draft = read_workbook(
        sheet(
            [1, "Jour 1", None, "Squat", "3 x 5"],
            [1, "Jour 2", None, "Dips", "3 x 5"],
            [1, "Lundi · Lourd", None, "Squat", "1 x 1"],
            [1, "Lourd", None, "Dips", "1 x 1"],
            [1, "Jour 1", None, "Curl", "3 x 12"],
        ),
        "x.xlsx",
    )
    sessions = draft.weeks[0].sessions
    assert [(s.label, s.weekday) for s in sessions] == [
        (None, None),
        (None, None),
        ("Lourd", 0),
        ("Lourd", None),
    ]
    assert [[r.exercise for r in s.rows] for s in sessions] == [
        ["Squat", "Curl"],
        ["Dips"],
        ["Squat"],
        ["Dips"],
    ]


def test_a_row_with_only_its_week_makes_an_empty_week():
    draft = read_workbook(
        sheet([1, "Jour 1", None, "Squat", "3 x 5"], ["Semaine 2"], ["Semaine 3", "Jour 1"]),
        "x.xlsx",
    )
    assert [(w.number, len(w.sessions)) for w in draft.weeks] == [(1, 1), (2, 0), (3, 1)]
    assert draft.weeks[2].sessions[0].rows == []
    assert draft.issues == []
