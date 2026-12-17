"""The Program Import grammar (#34): the fixed spellings of the oritank template and of the
Athlete's two gym-split layouts, read exactly as written, with no guessing.

Each parser takes one cell value (``None``, a string, or a number as openpyxl gives it) and
returns ``None`` for a blank cell, the parsed value, or raises ``Unreadable``. The importer keeps
an unreadable cell's text as a note and flags it on the review screen (decision I2).

Every value is checked against the bounds the Programs API enforces (sets 1–99, reps 0–999,
% 1–150, RPE 6–10 in half steps, load 0–1000 kg, EMOM 1–120 min), so a parsed Prescription can
always be stored.
"""

import math
import re
import unicodedata
from dataclasses import dataclass, field

from oritank.api.logging import MAX_LOAD_KG


class Unreadable(ValueError):
    """The cell is not in any of the fixed spellings."""


MAX_SETS = 99
MAX_REPS = 999
MAX_EMOM = 120

_NUM = r"\d+(?:[.,]\d+)?"
_X = r"\s*[x×]\s*"
_SIDE = r"par\s+(?:jambe|c[oô]t[eé])"
_INTENSITY = (
    rf"(?:(?P<pmin>{_NUM})(?:\s*-\s*(?P<pmax>{_NUM}))?\s*%(?:\s*1\s*rm)?"
    rf"|rpe\s*(?P<rmin>{_NUM})(?:\s*-\s*(?P<rmax>{_NUM}))?)"
)
_REPS = (
    r"(?:(?P<amrap>amrap)(?:\s*\((?P<note>[^)]*)\))?"
    r"|(?P<rmin_>\d+)(?:\s*-\s*(?P<rmax_>\d+))?(?P<plus>\s*\+)?)"
)
_TAIL = rf"(?P<side1>\s+{_SIDE})?(?:\s*(?:@|à)\s*{_INTENSITY})?(?P<side2>\s+{_SIDE})?"
_STANDARD = re.compile(
    rf"(?:-\s*(?P<band>{_NUM})\s*kg\s*)?"
    rf"(?P<sets>\d+)(?:{_X}{_REPS}|\s*(?P<bare>s[eé]ries|sets))"
    rf"{_TAIL}",
    re.IGNORECASE,
)
_EMOM = re.compile(
    rf"emom\s*(?P<minutes>\d+)\s*['’′]?(?:{_X}{_REPS})?{_TAIL}",
    re.IGNORECASE,
)
_LOAD = re.compile(rf"(?P<minus>-)?\s*(?P<kg>{_NUM})\s*(?:kg)?", re.IGNORECASE)
_RPE = re.compile(rf"(?:@\s*)?(?:rpe\s*)?(?P<min>{_NUM})(?:\s*-\s*(?P<max>{_NUM}))?", re.IGNORECASE)
_BODYWEIGHT = frozenset({"pdc", "bw", "poids de corps", "bodyweight", "poids corporel"})
_PARENS = re.compile(r"\(([^()]*)\)")
_SUPERSET = re.compile(r"superset(?: (\S{1,8}))?", re.IGNORECASE)
_DAY_NUMBER = re.compile(r"(?:jour|day)\s*\d{1,2}", re.IGNORECASE)
_DAY_SEPARATOR = " · "
_WEEK = re.compile(r"(?:semaine|week|sem|s|w)?\s*(\d{1,2})", re.IGNORECASE)
_WEEKDAYS = {
    name: day
    for day, names in enumerate(
        [
            ("lundi", "monday"),
            ("mardi", "tuesday"),
            ("mercredi", "wednesday"),
            ("jeudi", "thursday"),
            ("vendredi", "friday"),
            ("samedi", "saturday"),
            ("dimanche", "sunday"),
        ]
    )
    for name in names
}


@dataclass(frozen=True)
class Prescribed:
    """A readable ``Séries x Rep`` cell, in the Prescription's own fields."""

    sets: int
    reps_min: int | None = None
    reps_max: int | None = None
    amrap: bool = False
    per_side: bool = False
    percent_min: float | None = None
    percent_max: float | None = None
    rpe_min: float | None = None
    rpe_max: float | None = None
    emom_minutes: int | None = None
    band_kg: float | None = None  # assistance written in the cell: "-20kg 2x4"
    note: str | None = None


@dataclass(frozen=True)
class Load:
    """A readable ``Charge`` cell. ``band`` is the assistance, stored as a positive kg."""

    kind: str  # "kg" | "bodyweight" | "band"
    kg: float


@dataclass(frozen=True)
class NameParts:
    name: str
    notes: list[str] = field(default_factory=list)
    superset: bool = False
    superset_label: str | None = None  # "(superset A)": the group, as written (#35)


def _text(value) -> str | None:
    """The cell as stripped text (spaces, tabs, a trailing period), or None when blank."""
    if value is None:
        return None
    if isinstance(value, bool):
        raise Unreadable("a true/false cell")
    if isinstance(value, float) and value.is_integer():
        value = int(value)
    text = " ".join(str(value).split()).rstrip(".").strip()
    return text or None


def _number(text: str) -> float:
    value = float(text.replace(",", "."))
    if not math.isfinite(value):
        raise Unreadable("not a finite number")
    return value


def _range(low: str | None, high: str | None, lo: float, hi: float, *, integer=False):
    """Parse a min-max pair within [lo, hi]. An equal max collapses to an exact value."""
    if low is None:
        return None, None
    a = _number(low)
    b = _number(high) if high is not None else None
    for v in (a, b):
        if v is not None and not lo <= v <= hi:
            raise Unreadable("out of range")
    if b is not None and b < a:
        raise Unreadable("range upside down")
    if b == a:
        b = None
    if integer:
        return int(a), (int(b) if b is not None else None)
    return a, b


def _rpe_range(low: str | None, high: str | None):
    a, b = _range(low, high, 6, 10)
    for v in (a, b):
        if v is not None and not (v * 2).is_integer():
            raise Unreadable("RPE is in half steps")
    return a, b


def parse_prescription(value) -> Prescribed | None:
    if isinstance(value, int | float) and not isinstance(value, bool):
        raise Unreadable("a number is not a prescription")
    text = _text(value)
    if text is None:
        return None
    if m := _EMOM.fullmatch(text):
        minutes = int(m["minutes"])
        if not 1 <= minutes <= MAX_EMOM:
            raise Unreadable("EMOM minutes out of range")
        return _prescribed(m, sets=minutes, emom_minutes=minutes)
    m = _STANDARD.fullmatch(text)
    if m is None:
        raise Unreadable("not a known prescription")
    sets = int(m["sets"])
    if not 1 <= sets <= MAX_SETS:
        raise Unreadable("sets out of range")
    band, _ = _range(m["band"], None, 0, MAX_LOAD_KG)
    return _prescribed(m, sets=sets, band_kg=band)


def _prescribed(m: re.Match, **fields) -> Prescribed:
    """The reps, per side and intensity parts the standard and EMOM forms share."""
    if m["side1"] and m["side2"]:
        raise Unreadable("per side written twice")
    reps_min, reps_max = _range(m["rmin_"], m["rmax_"], 0, MAX_REPS, integer=True)
    percent_min, percent_max = _range(m["pmin"], m["pmax"], 1, 150)
    rpe_min, rpe_max = _rpe_range(m["rmin"], m["rmax"])
    note = " ".join(m["note"].split()) if m["note"] else None
    return Prescribed(
        reps_min=reps_min,
        reps_max=reps_max,
        amrap=bool(m["amrap"] or m["plus"]),
        per_side=bool(m["side1"] or m["side2"]),
        percent_min=percent_min,
        percent_max=percent_max,
        rpe_min=rpe_min,
        rpe_max=rpe_max,
        note=note or None,
        **fields,
    )


def parse_load(value) -> Load | None:
    """``Charge``: kg (added kg on weighted lifts), ``PDC`` (bodyweight, no added load), or a
    negative number for band assistance."""
    text = _text(value)
    if text is None:
        return None
    if text.casefold() in _BODYWEIGHT:
        return Load("bodyweight", 0.0)
    m = _LOAD.fullmatch(text)
    if m is None:
        raise Unreadable("not a load")
    kg = _number(m["kg"])
    if kg > MAX_LOAD_KG:
        raise Unreadable("load out of range")
    return Load("band" if m["minus"] else "kg", kg)


def parse_rpe(value) -> tuple[float, float | None] | None:
    text = _text(value)
    if text is None:
        return None
    m = _RPE.fullmatch(text)
    if m is None:
        raise Unreadable("not an RPE")
    low, high = _rpe_range(m["min"], m["max"])
    return low, high  # type: ignore[return-value]


def split_name(value) -> NameParts:
    """``Exercice``: the name without its parenthesised parts, each of which is a note, except
    ``(superset)``, which marks the row as one of a Superset. Recognised notes (``opener``,
    ``single``, a pause such as ``3 secondes en bas``, a tempo such as ``3-1-0``) and any other
    note are kept as written."""
    try:
        text = _text(value) or ""
    except Unreadable:
        text = ""
    notes: list[str] = []
    superset = False
    label = None
    for inner in _PARENS.findall(text):
        inner = " ".join(inner.split())
        if m := _SUPERSET.fullmatch(inner):
            superset = True
            label = m[1] or label
        elif inner:
            notes.append(inner)
    name = " ".join(_PARENS.sub(" ", text).split())
    return NameParts(name, notes, superset, label)


def week_number(value) -> int | None:
    """``Week 3``, ``Semaine 3``, ``S3`` or ``3`` → 3 (1 to 99); anything else is None."""
    if isinstance(value, bool) or value is None:
        return None
    if isinstance(value, float):
        if not value.is_integer():
            return None
        value = int(value)
    m = _WEEK.fullmatch(" ".join(str(value).split()))
    if m is None:
        return None
    number = int(m[1])
    return number if 1 <= number <= 99 else None


def _plain(text: str) -> str:
    decomposed = unicodedata.normalize("NFKD", text.casefold())
    return "".join(c for c in decomposed if not unicodedata.combining(c)).strip()


def day_label(value) -> tuple[str | None, int | None]:
    """``Jour``: a weekday name gives its number (0 = Monday) and no label; ``Lundi · Lourd``
    gives both; ``Jour N`` / ``Day N`` is only the Session's number, which the screen shows
    anyway, so no label (#35). Anything else is kept as the Session's label."""
    try:
        text = _text(value)
    except Unreadable:
        text = None
    if text is None or _DAY_NUMBER.fullmatch(text):
        return None, None
    head, separator, name = text.partition(_DAY_SEPARATOR.strip())
    if separator:
        weekday = _WEEKDAYS.get(_plain(head))
        if weekday is not None:
            return name.strip() or None, weekday
    weekday = _WEEKDAYS.get(_plain(text))
    return (None, weekday) if weekday is not None else (text, None)


def parse_attempt(value) -> tuple[float | None, str | None]:
    """An Attempt Plan cell: kg, or text kept for the rules (``45 ou rien``)."""
    text = _text(value)
    if text is None:
        return None, None
    try:
        load = parse_load(text)
    except Unreadable:
        load = None
    if load is None or load.kind != "kg":
        return None, text
    return load.kg, None
