"""Spreadsheets for the Program Import tests (#34), generated with openpyxl.

They reproduce the **layouts** of the oritank template and of the Athlete's two gym-split
files (as described on the research/gym-split-structure branch). Every Exercise, load, %,
RPE, date and rule here is invented; no real file or number is used.
"""

import io
from datetime import date

from openpyxl import Workbook

WEEK_HEADER = [
    "Semaine",
    "Jour",
    "Upper/Lower/Pullups",
    "Exercice",
    "Séries x Rep",
    "Charge",
    "RPE",
]


def to_bytes(wb: Workbook) -> bytes:
    out = io.BytesIO()
    wb.save(out)
    return out.getvalue()


def workbook(*sheets: tuple[str, list[list]]) -> bytes:
    """A workbook with one sheet per (title, rows)."""
    wb = Workbook()
    wb.remove(wb.active)
    for title, rows in sheets:
        ws = wb.create_sheet(title)
        for row in rows:
            ws.append(row)
    return to_bytes(wb)


def template_workbook() -> bytes:
    """The standard oritank template: Programme, Semaine N, Compète and Règles."""
    return workbook(
        (
            "Programme",
            [
                ["Nom", "Bloc test"],
                ["Date de début", date(2027, 1, 4)],
                ["Compétition", "Open de test"],
                ["Date de compétition", date(2027, 3, 6)],
                ["Fédération", "Fédé test"],
                [],
                ["Semaine", "Phase"],
                [1, "build"],
                [2, "peak"],
            ],
        ),
        (
            "Semaine 1",
            [
                WEEK_HEADER,
                ["Semaine 1", "Jour 1", "Lower", "Back Squat", "4 x 5 @ 70%", 115, "7"],
                ["Semaine 1", "Jour 1", "Upper", "Dips lestés", "3 x 6-8", 10, "7-8"],
                ["Semaine 1", "Jour 1", "Back", "Rowing (superset)", "3 x 10", None, None],
                ["Semaine 1", "Jour 1", "Upper", "Curl marteau (superset)", "3 x 12", 8, None],
                ["Semaine 1", "Jour 2", "MU", "Muscle-up", "Emom 6' x 2", "PDC", None],
                ["Semaine 1", "Jour 2", "Lower", "Fente bulgare", "3 x 8 par jambe", 12.5, "8"],
                [
                    "Semaine 1",
                    "Jour 2",
                    "Pull ups",
                    "Traction lestée (pause 2s)",
                    "4 x 3",
                    15,
                    None,
                ],
            ],
        ),
        (
            "Semaine 2",
            [
                WEEK_HEADER,
                ["Semaine 2", "Jour 1", "Lower", "Back Squat", "3 x 3 @ 80-82%", 125, "8"],
                ["Semaine 2", "Jour 1", "MU", "Muscle-up", "3 x 2", -10, None],
                ["Semaine 2", "Jour 1", "Upper", "Dips lestés", "3 x AMRAP", None, None],
            ],
        ),
        (
            "Compète",
            [
                ["Mouvement", "Opener", "2e essai", "3e essai", "Règle"],
                ["Back Squat", 150, 157.5, 162.5, "3e si le 2e est rapide"],
                ["Dips lestés", 20, 22.5, "25 ou rien", "jamais un max"],
            ],
        ),
        ("Règles", [["Notation"], ["S x R", "séries x répétitions"]]),
    )


def layout_a_workbook() -> bytes:
    """Layout A: one long sheet with every Week stacked, a title row, six columns (no RPE
    column: RPE sits in the prescription), and messy whitespace."""
    rows = [
        ["Programme test", None, None, None, None, None],
        WEEK_HEADER[:6],
        ["Week 1", "Jour 1", "Lower", "Back Squat\t", " 5 x 5 @ 64-69% 1RM.", 110],
        ["Week 1", "Jour 1", "Lower", "\tGoblet Squat", "3 x 9-11", None],
        ["Week 1", "Jour 1", "Back", "Tractions lestées", "4 x 5 @ RPE 7", 21.25],
        ["Week 1", "Jour 2", "Lower", "Fente marchée ", "3 x 11-13 par jambe", None],
        ["Week 1", "Jour 2", "Upper", "Pompes", "3 x AMRAP (1 rep avant échec)", None],
        [None, None, None, None, None, None],
        ["Week 2", "Jour 1", "Lower", "Back Squat", "1 x 1 à 95% 1RM", 135],
        ["Week 2", "Jour 1", "Pull ups", "Tractions lestées", "4 x 5 @ RPE 6-7.", 23.75],
        ["Week 2", "Jour 1", "Lower", "Squat pause (3 secondes en bas)", "4 x 3 @ 77.5%", "4 ou 5"],
    ]
    return workbook(("Sheet1", rows))


def layout_b_workbook() -> bytes:
    """Layout B: one sheet per Week with a dated title row and an RPE column, EMOMs, band
    assistance in the cell, Supersets (one orphan), weekday names, a rest row and a Compète
    attempt sheet with an empty "Validé en S4" column."""
    week2 = [
        ["Week 2 — 3 → 9 mars"],
        WEEK_HEADER,
        ["Week 2", "Jour 1", "MU", "MU pdc", "Emom 7'", "PDC", None],
        ["Week 2", "Jour 1", "MU", "MU elastique", "-20kg 2x4", None, None],
        ["Week 2", "Jour 1", "Upper", "Dips Lestes", "4 x 4", 35, "7-8"],
        ["Week 2", "Jour 2", "Back", "Tractions supination", "5 x 3", 25, "8"],
        ["Week 2", "Jour 2", "Back", "Lat pulldown (superset)", "3 x 10", 55, None],
        ["Week 2", "Jour 2", "Upper", "Ez curl (superset)", "3 x 12", 22.5, None],
        ["Week 2", "Jour 3", "MU", "MU (superset)", "Emom 10' x 1", None, None],
        ["Week 2", "Jour 3", "Upper", "Dips (superset)", "Emom 10' x 5", None, None],
    ]
    week3 = [
        ["Week 3 — 10 → 16 mars"],
        WEEK_HEADER,
        ["Week 3", "Lundi", "Lower", "Squat (opener)", "1 x 1", 150, "8"],
        ["Week 3", "Lundi", "Back", "Lat Pulldown (superset)", "3 x 10", 57.5, None],
        ["Week 3", "Mardi", "Repos", None, None, None, None],
        ["Week 3", "Mercredi", "Upper", "Dips Lestes (single)", "3 x 1", 45, "9"],
    ]
    compete = [
        ["Compète"],
        ["Mouvement", "Opener", "2e essai", "3e essai", "Validé en S4", None, "Règle"],
        ["Muscle-up lesté", 12.5, 15, "17,5 ou rien", None, None, "+2,5 max par séance"],
        ["Dips Lestes", 45, 50, 52.5, None, None, None],
    ]
    return workbook(("Week 2", week2), ("Week 3", week3), ("Compète", compete))
