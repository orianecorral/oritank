"""The block layout coaches send: one sheet per block, each Week under a ``BLOC 1 - Semaine 1``
title, each Session under ``Séance 1 - …`` with its own header row, and sets, reps, intensity
and load in separate columns.

Two columns mean something else than in the oritank template. ``intensité`` is the target;
``RPE`` next to it is what the Athlete felt, so it only goes to the note. ``EL+30`` is help from
a band: as a plain load it would read as added weight, so it stays a note too.
"""

import re

from oritank.catalog.text import normalise_name
from oritank.programs.grammar import Unreadable, parse_load, parse_prescription, parse_rpe

HEADERS = {
    "movement": {"mouvement", "movement"},
    "rest": {"repos", "rest"},
    "exercise": {"exercice", "exercise"},
    "sets": {"series", "sets"},
    "reps": {"repetitions", "reps", "rep"},
    "intensity": {"intensite", "intensity"},
    "load": {"charge", "load"},
    "felt": {"rpe"},
    "notes": {"notes", "note"},
}
_BLOCK = re.compile(
    r"(?P<block>(?:bloc|block)\s*\d{1,2})(?:\s*[-–—:]\s*|\s+(?=semaine|week))(?P<week>.+)",
    re.IGNORECASE,
)
_WEEK = re.compile(r"(?:semaine|week)\s*(?:n\s*°\s*)?(\d{1,2})", re.IGNORECASE)
_NAMED_WEEK = re.compile(_WEEK.pattern + r"\s*[-–—:(]\s*(?P<name>.{1,40})", re.IGNORECASE)
_SESSION = re.compile(
    r"(?:s[ée]ance|session)\s*(?P<number>\d{1,2})(?:\s*[-–—:]\s*(?P<name>.+))?", re.IGNORECASE
)
_DURATION = re.compile(r"\d+\s*(?:s|sec|secs|secondes?|min|minutes?|\"|'')", re.IGNORECASE)
_NOTHING = frozenset({"-", "–", "—", "/"})
_TO_FILL_IN = "a noter"


def is_header(columns: dict[str, int]) -> bool:
    return {"exercise", "sets", "reps"} <= columns.keys()


def week_title(text: str) -> str | None:
    """``BLOC 1 - TRANSITION`` → the Week as written; None when the text is no Week title."""
    patterns = (_BLOCK, _WEEK, _NAMED_WEEK)
    return text if any(p.fullmatch(text) for p in patterns) else None


def phase(title: str, number: int) -> str | None:
    """What a Week's title says beyond its place in the Program. Weeks are numbered in order, so
    a title with another number (after a transition week, or in block 2) is kept whole."""
    m = _BLOCK.fullmatch(title)
    week = m["week"].strip() if m else title
    numbered = _WEEK.fullmatch(week)
    if numbered is None:
        return week[:40]
    return None if int(numbered[1]) == number else title[:40]


def session_title(text: str) -> tuple[int, str | None] | None:
    """The Session's number and name; None when the text is no Session title."""
    m = _SESSION.fullmatch(text)
    return (int(m["number"]), m["name"]) if m else None


def blank(value) -> bool:
    return value is None or str(value).strip() in _NOTHING or not str(value).strip()


def read_sets(sets, reps) -> tuple[object, str | None]:
    """(the prescription, a hold such as ``20sec`` for the note)."""
    count = int(sets) if isinstance(sets, float) and sets.is_integer() else sets
    amount = int(reps) if isinstance(reps, float) and reps.is_integer() else reps
    if blank(amount):
        return parse_prescription(f"{count} sets"), None
    text = " ".join(str(amount).split())
    if _DURATION.fullmatch(text):
        return parse_prescription(f"{count} sets"), text
    return parse_prescription(f"{count} x {text}"), None


def read_intensity(value):
    """``RPE7,5`` or ``75%``, as a prescription holding only that."""
    return None if blank(value) else parse_prescription(f"1 x 1 @ {value}")


def read_load(value, intensity) -> float | None:
    """The kg, or None when there are none or the cell only repeats the target RPE."""
    if blank(value):
        return None
    try:
        load = parse_load(value)
    except Unreadable:
        if intensity is not None and intensity.rpe_min is not None and "rpe" in str(value).lower():
            if parse_rpe(value) == (intensity.rpe_min, intensity.rpe_max):
                return None
        raise
    if load.kind == "band":
        raise Unreadable("help from a band")
    return load.kg


def to_fill_in(value) -> bool:
    return blank(value) or normalise_name(str(value)) == _TO_FILL_IN
