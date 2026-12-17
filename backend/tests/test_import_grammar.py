"""The Program Import grammar (#34), one form at a time. Every value here is invented."""

import pytest

from oritank.programs.grammar import (
    Load,
    Prescribed,
    Unreadable,
    day_label,
    parse_attempt,
    parse_load,
    parse_prescription,
    parse_rpe,
    split_name,
    week_number,
)


def p(**fields) -> Prescribed:
    return Prescribed(**fields)


# --- Séries x Rep ------------------------------------------------------------------------------


@pytest.mark.parametrize(
    ("text", "expected"),
    [
        # S x R
        ("3 x 9", p(sets=3, reps_min=9)),
        ("3x9", p(sets=3, reps_min=9)),
        ("3 X 9", p(sets=3, reps_min=9)),
        ("3 × 9", p(sets=3, reps_min=9)),
        # S x R-R
        ("3 x 9-11", p(sets=3, reps_min=9, reps_max=11)),
        ("3 x 9 - 11", p(sets=3, reps_min=9, reps_max=11)),
        ("2 x 5-5", p(sets=2, reps_min=5)),
        # S x AMRAP, with or without a note
        ("3 x AMRAP", p(sets=3, amrap=True)),
        ("3 x amrap", p(sets=3, amrap=True)),
        ("3 x AMRAP (1 rep avant échec)", p(sets=3, amrap=True, note="1 rep avant échec")),
        # @ P% and @ P-P%, 1RM optional, à for @, decimal dot or comma
        ("4 x 4 @ 73%", p(sets=4, reps_min=4, percent_min=73)),
        ("4 x 4 @ 73% 1RM", p(sets=4, reps_min=4, percent_min=73)),
        ("5 x 2 @ 81-84% 1RM", p(sets=5, reps_min=2, percent_min=81, percent_max=84)),
        ("3 x 5 @ 64-69%", p(sets=3, reps_min=5, percent_min=64, percent_max=69)),
        ("1 x 1 à 95% 1RM", p(sets=1, reps_min=1, percent_min=95)),
        ("4 x 3 @ 77.5%", p(sets=4, reps_min=3, percent_min=77.5)),
        ("4 x 3 @ 77,5 %", p(sets=4, reps_min=3, percent_min=77.5)),
        ("3 x 8-10 @ 60%", p(sets=3, reps_min=8, reps_max=10, percent_min=60)),
        # @ RPE inside the cell (layout A)
        ("4 x 6 @ RPE 8", p(sets=4, reps_min=6, rpe_min=8)),
        ("4 x 6 @ RPE 6-7.", p(sets=4, reps_min=6, rpe_min=6, rpe_max=7)),
        ("4 x 6 @ rpe 7.5", p(sets=4, reps_min=6, rpe_min=7.5)),
        # par jambe / par côté, before or after the intensity
        ("3 x 11-13 par jambe", p(sets=3, reps_min=11, reps_max=13, per_side=True)),
        ("3 x 10 par côté", p(sets=3, reps_min=10, per_side=True)),
        ("3 x 10 par cote", p(sets=3, reps_min=10, per_side=True)),
        ("3 x 8 par jambe @ 50%", p(sets=3, reps_min=8, per_side=True, percent_min=50)),
        ("3 x 8 @ 50% par jambe", p(sets=3, reps_min=8, per_side=True, percent_min=50)),
        # Emom N' and Emom N' x R
        ("Emom 7'", p(sets=7, emom_minutes=7)),
        ("EMOM 10’", p(sets=10, emom_minutes=10)),
        ("Emom 6", p(sets=6, emom_minutes=6)),
        ("Emom 8' x 2", p(sets=8, emom_minutes=8, reps_min=2)),
        ("Emom 8'x3", p(sets=8, emom_minutes=8, reps_min=3)),
        ("Emom 8' x 2 par côté", p(sets=8, emom_minutes=8, reps_min=2, per_side=True)),
        # Band assistance written in the cell (layout B)
        ("-20kg 2x4", p(sets=2, reps_min=4, band_kg=20)),
        ("-12,5 kg 3 x 5", p(sets=3, reps_min=5, band_kg=12.5)),
        # Tolerated whitespace and punctuation
        (" 4 x 3 @ 70%", p(sets=4, reps_min=3, percent_min=70)),
        ("3 x 12-15\t", p(sets=3, reps_min=12, reps_max=15)),
        ("4 x 3 @ 70% 1RM.", p(sets=4, reps_min=3, percent_min=70)),
        ("\t3  x  9 ", p(sets=3, reps_min=9)),
    ],
)
def test_prescription_forms(text, expected):
    assert parse_prescription(text) == expected


@pytest.mark.parametrize("text", [None, "", "   ", "\t"])
def test_blank_prescription_is_none(text):
    assert parse_prescription(text) is None


def test_a_number_cell_is_unreadable_as_a_prescription():
    with pytest.raises(Unreadable):
        parse_prescription(5)


@pytest.mark.parametrize(
    "text",
    [
        "3 sets lourds",
        "x 9",
        "3 x",
        "3 x 9 @",
        "1 x 1 à >100% 1RM",
        "3 x 9 @ 70",
        "3 x 11-9",  # range upside down
        "0 x 5",  # sets 1-99
        "100 x 5",
        "3 x 1000",  # reps 0-999
        "3 x 5 @ 0%",  # % 1-150
        "3 x 5 @ 151%",
        "3 x 5 @ 80-70%",
        "3 x 5 @ RPE 5",  # RPE 6-10 in half steps
        "3 x 5 @ RPE 7.3",
        "3 x 5 @ RPE 9-8",
        "Emom 0'",  # EMOM 1-120 min
        "Emom 121'",
        "-1001kg 2x4",  # load 0-1000
        "3 x 5 par jambe par côté",
        "Emom 7' x",
    ],
)
def test_unreadable_prescriptions(text):
    with pytest.raises(Unreadable):
        parse_prescription(text)


# --- Charge ------------------------------------------------------------------------------------


@pytest.mark.parametrize(
    ("value", "expected"),
    [
        (None, None),
        ("", None),
        ("  ", None),
        (60, Load(kind="kg", kg=60)),
        (62.25, Load(kind="kg", kg=62.25)),
        (0, Load(kind="kg", kg=0)),
        ("60", Load(kind="kg", kg=60)),
        ("62,5", Load(kind="kg", kg=62.5)),
        ("62.5 kg", Load(kind="kg", kg=62.5)),
        ("PDC", Load(kind="bodyweight", kg=0)),
        ("pdc", Load(kind="bodyweight", kg=0)),
        ("BW", Load(kind="bodyweight", kg=0)),
        (-20, Load(kind="band", kg=20)),
        ("-15", Load(kind="band", kg=15)),
        ("-12,5kg", Load(kind="band", kg=12.5)),
    ],
)
def test_load_forms(value, expected):
    assert parse_load(value) == expected


@pytest.mark.parametrize("value", ["4 ou 5", "lourd", 1001, -1001, "1e999", True, float("nan")])
def test_unreadable_loads(value):
    with pytest.raises(Unreadable):
        parse_load(value)


# --- RPE ---------------------------------------------------------------------------------------


@pytest.mark.parametrize(
    ("value", "expected"),
    [
        (None, None),
        ("", None),
        (8, (8.0, None)),
        (7.5, (7.5, None)),
        ("7", (7.0, None)),
        ("7-8", (7.0, 8.0)),
        ("7 - 8", (7.0, 8.0)),
        ("8,5", (8.5, None)),
        ("RPE 8", (8.0, None)),
        ("@ RPE 7-8.", (7.0, 8.0)),
        ("8-8", (8.0, None)),
    ],
)
def test_rpe_forms(value, expected):
    assert parse_rpe(value) == expected


@pytest.mark.parametrize("value", ["5", "11", "7.3", "9-8", "facile", True, 12])
def test_unreadable_rpe(value):
    with pytest.raises(Unreadable):
        parse_rpe(value)


# --- Exercice: name, notes and the superset marker ----------------------------------------------


@pytest.mark.parametrize(
    ("text", "name", "notes", "superset"),
    [
        ("Back Squat", "Back Squat", [], False),
        ("Back Squat\t", "Back Squat", [], False),
        ("\tGoblet Squat ", "Goblet Squat", [], False),
        ("Rowing (superset)", "Rowing", [], True),
        ("Rowing (Superset)", "Rowing", [], True),
        ("Squat (opener)", "Squat", ["opener"], False),
        ("Dips lestés (single)", "Dips lestés", ["single"], False),
        ("Pause Squat (3 secondes en bas)", "Pause Squat", ["3 secondes en bas"], False),
        ("Front squat (3-1-0)", "Front squat", ["3-1-0"], False),
        ("Pull-ups (poids corporel)", "Pull-ups", ["poids corporel"], False),
        ("Curl (focus technique) (superset)", "Curl", ["focus technique"], True),
        ("Tempo Squat 3-1-0", "Tempo Squat 3-1-0", [], False),
        ("  Row   inversé  ", "Row inversé", [], False),
        ("(superset)", "", [], True),
        (None, "", [], False),
        (12, "12", [], False),
    ],
)
def test_split_name(text, name, notes, superset):
    parts = split_name(text)
    assert (parts.name, parts.notes, parts.superset) == (name, notes, superset)


# --- Semaine, Jour, attempts --------------------------------------------------------------------


@pytest.mark.parametrize(
    ("value", "expected"),
    [
        (3, 3),
        (3.0, 3),
        ("3", 3),
        ("Week 3", 3),
        ("Semaine 12", 12),
        ("S4", 4),
        ("semaine\t2 ", 2),
        (None, None),
        ("", None),
        ("Bloc", None),
        (0, None),
        (3.5, None),
        (100, None),
        (True, None),
    ],
)
def test_week_number(value, expected):
    assert week_number(value) == expected


@pytest.mark.parametrize(
    ("value", "expected"),
    [
        # "Jour N" is the Session's number, which the screen shows anyway: no name (#35).
        ("Jour 1", (None, None)),
        ("Day 2", (None, None)),
        ("jour  12", (None, None)),
        ("Jour 1 bis", ("Jour 1 bis", None)),
        # "<weekday> · <name>" gives both (#35).
        ("Lundi · Lourd", ("Lourd", 0)),
        ("samedi ·  Upper A ", ("Upper A", 5)),
        ("Lundi ·", (None, 0)),
        ("Lourd · Lundi", ("Lourd · Lundi", None)),
        ("Lundi", (None, 0)),
        ("mardi", (None, 1)),
        ("Mercredi ", (None, 2)),
        ("Jeudi", (None, 3)),
        ("Vendredi", (None, 4)),
        ("Samedi", (None, 5)),
        ("Dimanche", (None, 6)),
        ("Monday", (None, 0)),
        ("sunday", (None, 6)),
        (3, ("3", None)),
        (None, (None, None)),
        ("", (None, None)),
    ],
)
def test_day_label(value, expected):
    assert day_label(value) == expected


@pytest.mark.parametrize(
    ("value", "expected"),
    [
        (None, (None, None)),
        ("", (None, None)),
        (42.5, (42.5, None)),
        ("42,5", (42.5, None)),
        ("40 kg", (40.0, None)),
        ("45 ou rien", (None, "45 ou rien")),
        (-3, (None, "-3")),
        (1001, (None, "1001")),
    ],
)
def test_attempt(value, expected):
    assert parse_attempt(value) == expected


# --- odd cells (coverage pass) -----------------------------------------------------------------


def test_a_true_false_cell_is_never_a_value():
    with pytest.raises(Unreadable):
        parse_load(True)
    assert split_name(True).name == ""
    assert day_label(False) == (None, None)


def test_a_number_too_long_to_be_finite_is_unreadable():
    with pytest.raises(Unreadable):
        parse_load("9" * 400)


def test_a_whole_float_cell_reads_as_its_integer():
    assert parse_load(80.0) == Load("kg", 80.0)
    assert week_number(3.0) == 3
    assert split_name(12.0).name == "12"


# --- additions for the export round trip (#35) ---------------------------------------------------


@pytest.mark.parametrize(
    ("text", "expected"),
    [
        # AMRAP with a minimum: S x R+ and S x R-R+
        ("3 x 5+", p(sets=3, reps_min=5, amrap=True)),
        ("3 x 5 +", p(sets=3, reps_min=5, amrap=True)),
        ("3 x 5-8+", p(sets=3, reps_min=5, reps_max=8, amrap=True)),
        ("3 x 5+ par côté @ 70%", p(sets=3, reps_min=5, amrap=True, per_side=True, percent_min=70)),
        # Sets with no reps
        ("3 séries", p(sets=3)),
        ("3 series", p(sets=3)),
        ("2 sets", p(sets=2)),
        ("4 séries par côté @ 60-65%", p(sets=4, per_side=True, percent_min=60, percent_max=65)),
        # EMOM: a rep range, a minimum, AMRAP, per side and an intensity
        ("Emom 10' x 3-5", p(sets=10, emom_minutes=10, reps_min=3, reps_max=5)),
        ("Emom 10' x 3+", p(sets=10, emom_minutes=10, reps_min=3, amrap=True)),
        ("Emom 10' x AMRAP", p(sets=10, emom_minutes=10, amrap=True)),
        ("Emom 10' @ 50%", p(sets=10, emom_minutes=10, percent_min=50)),
        (
            "Emom 9' x 2 par côté @ 60-70%",
            p(sets=9, emom_minutes=9, reps_min=2, per_side=True, percent_min=60, percent_max=70),
        ),
        ("Emom 6' x 1 @ RPE 8", p(sets=6, emom_minutes=6, reps_min=1, rpe_min=8)),
    ],
)
def test_export_prescription_forms(text, expected):
    assert parse_prescription(text) == expected


@pytest.mark.parametrize("text", ["3 séries x 5", "séries", "3 x +", "Emom 6' x 3-1", "0 séries"])
def test_unreadable_export_forms(text):
    with pytest.raises(Unreadable):
        parse_prescription(text)


@pytest.mark.parametrize(
    ("text", "name", "notes", "label"),
    [
        ("Rowing (superset A)", "Rowing", [], "A"),
        ("Rowing (Superset b2)", "Rowing", [], "b2"),
        ("Rowing (superset  A) (lent)", "Rowing", ["lent"], "A"),
        ("Rowing (superset)", "Rowing", [], None),
        # A label longer than a group label can be is a note, not a marker.
        ("Rowing (superset avec le curl)", "Rowing", ["superset avec le curl"], None),
    ],
)
def test_superset_label(text, name, notes, label):
    parts = split_name(text)
    assert (parts.name, parts.notes, parts.superset_label) == (name, notes, label)
    assert parts.superset == (label is not None or "(superset)" in text.casefold())
