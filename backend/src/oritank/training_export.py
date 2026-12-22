"""Training data export (#35): the Athlete's ``Journal``, ``Records`` and ``Notes``.

* **Journal:** one row per ticked set of a live Workout, oldest Workout first, each block in
  logbook order (the phone's ``setRows``: position, left before right, Drop Set steps). The
  date is the Workout's start in the Athlete's timezone; the Exercise is followed through the
  Athlete's merges to the kept one's display name; kg is as stored (added kg, or assistance).
  A Competition's Attempts (#39) are listed with its sets, dated by the Competition day, their
  type giving the judges' call.
* **Records:** one row per Exercise with a record or a Reference Max, through
  ``training_math.personal_records`` with the phone's Progress rules (``progress/logic.ts``):
  merged ids count for the kept Exercise, left/right pairs fold into their weaker side, and a
  set that needs a bodyweight and has none takes the nearest Weigh-in, or is left out when
  there is none. Good Lifts feed the e1RM and the Competition PR, never the rep maxes.

* **Notes:** one row per note: a Workout's, an Exercise's that day (with its tags and what the
  coach asked for), a set's, then the Cues pinned to an Exercise. Ticked sets or not.

Everything is read through ``scoped``: only the signed-in Athlete's live rows. Text cells go
through the template writer's ``put``, so they are never formulas.
"""

import io
import uuid
from dataclasses import dataclass, replace
from datetime import date, datetime
from zoneinfo import ZoneInfo, ZoneInfoNotFoundError

from openpyxl import Workbook
from sqlalchemy import select
from sqlalchemy.orm import Session

from oritank import training_math as tm
from oritank.catalog import personal
from oritank.catalog.models import Exercise
from oritank.models import Athlete
from oritank.ownership import scoped
from oritank.programs.exporter import put_row, widths
from oritank.programs.models import Prescription, ReferenceMax
from oritank.videos.models import LiftVideo
from oritank.workouts.models import ExerciseNote, WeighIn, Workout, WorkoutBlock, WorkoutSet

NEEDS_BODYWEIGHT = frozenset({"weighted_bodyweight", "assisted", "bodyweight"})
MAX_REP_COLUMNS = 10

TEXT = {
    "fr": {
        "journal": "Journal",
        "records": "Records",
        "journal_header": (
            "Date",
            "Exercice",
            "Série",
            "Côté",
            "kg",
            "Reps",
            "Durée (s)",
            "RPE",
            "Type",
            "Non comptée",
            "Vidéo",
        ),
        "records_header": (
            "Exercice",
            "Max de référence",
            "e1RM",
            "Date e1RM",
            "PR compétition",
        ),
        "reps": lambda n: "1 rep" if n == 1 else f"{n} reps",
        "types": {
            "warmup": "échauffement",
            "working": "travail",
            "amrap": "AMRAP",
            "drop": "dégressive",
            "attempt": "tentative",
        },
        "results": {"good": "tentative · validée", "no": "tentative · refusée"},
        "sides": {"left": "gauche", "right": "droite"},
        "yes": "oui",
        "no": "non",
        "notes": "Notes",
        "notes_header": ("Date", "Exercice", "Sur", "Étiquettes", "Note", "Consigne du coach"),
        "on_workout": "séance",
        "on_exercise": "exercice",
        "on_set": "série {n}",
        "cue": "repère épinglé",
        "tags": {
            "pain": "douleur",
            "technique": "technique",
            "easy": "facile",
            "hard": "dur",
            "tired": "fatigue",
        },
    },
    "en": {
        "journal": "Journal",
        "records": "Records",
        "journal_header": (
            "Date",
            "Exercise",
            "Set",
            "Side",
            "kg",
            "Reps",
            "Duration (s)",
            "RPE",
            "Type",
            "Uncounted",
            "Video",
        ),
        "records_header": ("Exercise", "Reference Max", "e1RM", "e1RM date", "Competition PR"),
        "reps": lambda n: "1 rep" if n == 1 else f"{n} reps",
        "types": {
            "warmup": "warm-up",
            "working": "working",
            "amrap": "AMRAP",
            "drop": "drop",
            "attempt": "attempt",
        },
        "results": {"good": "attempt · good lift", "no": "attempt · no lift"},
        "sides": {"left": "left", "right": "right"},
        "yes": "yes",
        "no": "no",
        "notes": "Notes",
        "notes_header": ("Date", "Exercise", "About", "Tags", "Note", "Coach's note"),
        "on_workout": "workout",
        "on_exercise": "exercise",
        "on_set": "set {n}",
        "cue": "pinned cue",
        "tags": {
            "pain": "pain",
            "technique": "technique",
            "easy": "easy",
            "hard": "hard",
            "tired": "tired",
        },
    },
}


@dataclass
class _Kept:
    id: uuid.UUID
    name: str
    load_kind: str


def _zone(athlete: Athlete) -> ZoneInfo:
    try:
        return ZoneInfo(athlete.timezone)
    except (ZoneInfoNotFoundError, ValueError):
        return ZoneInfo("UTC")


def _kept(db: Session, athlete: Athlete, ids: set[uuid.UUID]) -> dict[uuid.UUID, _Kept]:
    """Each Exercise id → the Exercise its sets count for, as the Athlete sees it."""
    out: dict[uuid.UUID, _Kept] = {}
    for eff in personal.effective_catalog(db, athlete):
        kept = _Kept(eff.id, eff.name, eff.load_kind)
        out[eff.id] = kept
        for merged in eff.merged_ids:
            out[uuid.UUID(merged)] = kept
    for missing in ids - out.keys():  # gone from the catalog since: its stored row
        ex = db.get_one(Exercise, missing)
        out[missing] = _Kept(ex.id, ex.name_in(athlete.language), ex.load_kind)
    return out


def _nearest(weigh_ins: list[WeighIn], day: date) -> float | None:
    """The Weigh-in nearest in days; the earlier one on a tie (``nearestWeighIn``)."""
    best: WeighIn | None = None
    for w in weigh_ins:  # oldest first
        if best is None or abs((w.measured_on - day).days) < abs((best.measured_on - day).days):
            best = w
    return best.bodyweight_kg if best is not None else None


def _side_order(s: WorkoutSet) -> int:
    return 1 if s.side == "right" else 0


@dataclass
class _Row:
    workout: Workout
    block: WorkoutBlock
    set: WorkoutSet
    day: date


def _rows(db: Session, athlete: Athlete) -> list[_Row]:
    """Ticked sets of live Workouts and blocks, Journal order."""
    workouts = {w.id: w for w in db.scalars(scoped(select(Workout), Workout, athlete))}
    blocks = {
        b.id: b
        for b in db.scalars(scoped(select(WorkoutBlock), WorkoutBlock, athlete))
        if b.workout_id in workouts
    }
    sets = [
        s
        for s in db.scalars(
            scoped(select(WorkoutSet), WorkoutSet, athlete).where(WorkoutSet.done_at.is_not(None))
        )
        if s.block_id in blocks and not s.missed
    ]
    zone = _zone(athlete)
    rows = []
    for s in sets:
        block = blocks[s.block_id]
        workout = workouts[block.workout_id]
        # A Competition is dated by its own day (#39), as the phone's Progress dates it.
        day = workout.competition_date or workout.started_at.astimezone(zone).date()
        rows.append(_Row(workout, block, s, day))
    rows.sort(
        key=lambda r: (
            r.workout.started_at,
            str(r.workout.id),
            r.block.position,
            str(r.block.id),
            r.set.position,
            _side_order(r.set),
            r.set.drop_step,
            r.set.done_at,
        )
    )
    return rows


def training_workbook(db: Session, athlete: Athlete) -> bytes:
    text = TEXT.get(athlete.language, TEXT["fr"])
    rows = _rows(db, athlete)
    maxes = list(db.scalars(scoped(select(ReferenceMax), ReferenceMax, athlete)))
    ids = {r.set.exercise_id for r in rows} | {m.exercise_id for m in maxes}
    kept = _kept(db, athlete, ids)
    videos = set(db.scalars(scoped(select(LiftVideo.set_id), LiftVideo, athlete)))

    wb = Workbook()
    journal = wb.active
    journal.title = text["journal"]
    _journal(journal, rows, kept, videos, text)
    weigh_ins = list(
        db.scalars(scoped(select(WeighIn), WeighIn, athlete).order_by(WeighIn.measured_on))
    )
    _records(wb.create_sheet(text["records"]), rows, maxes, kept, weigh_ins, text)
    _notes(wb.create_sheet(text["notes"]), db, athlete, text)
    out = io.BytesIO()
    wb.save(out)
    return out.getvalue()


def _journal(ws, rows: list[_Row], kept, videos: set[uuid.UUID], text) -> None:
    put_row(ws, 1, text["journal_header"], bold=True)
    ws.freeze_panes = "A2"
    numbers: dict[uuid.UUID, dict[int, int]] = {}
    for i, r in enumerate(rows, start=2):
        s = r.set
        per_block = numbers.setdefault(r.block.id, {})
        number = per_block.setdefault(s.position, len(per_block) + 1)
        exercise = kept[s.exercise_id]
        put_row(
            ws,
            i,
            (
                r.day,
                exercise.name,
                number,
                text["sides"].get(s.side) if s.side else None,
                s.load_kg,
                s.reps,
                s.duration_s,
                s.rpe,
                _type(s, text),
                text["yes"] if s.uncounted else None,
                text["yes"] if s.id in videos else text["no"],
            ),
        )
    widths(ws, 12, 32, 6, 8, 8, 6, 10, 6, 14, 12, 7)


def _notes(ws, db: Session, athlete: Athlete, text) -> None:
    """Every note the Athlete wrote, oldest Workout first, then the Cues."""
    put_row(ws, 1, text["notes_header"], bold=True)
    ws.freeze_panes = "A2"
    widths(ws, 12, 32, 16, 20, 70, 50)
    blocks: dict[uuid.UUID, list[WorkoutBlock]] = {}
    for b in db.scalars(
        scoped(select(WorkoutBlock), WorkoutBlock, athlete).order_by(WorkoutBlock.position)
    ):
        blocks.setdefault(b.workout_id, []).append(b)
    sets: dict[uuid.UUID, list[WorkoutSet]] = {}
    for s in db.scalars(scoped(select(WorkoutSet), WorkoutSet, athlete)):
        sets.setdefault(s.block_id, []).append(s)
    cues = list(
        db.scalars(
            scoped(select(ExerciseNote), ExerciseNote, athlete).order_by(ExerciseNote.created_at)
        )
    )
    ids = {b.exercise_id for found in blocks.values() for b in found}
    kept = _kept(db, athlete, ids | {c.exercise_id for c in cues})
    # The coach's words, even from a Program deleted since.
    asked = dict(
        db.execute(
            select(Prescription.id, Prescription.note).where(
                Prescription.athlete_id == athlete.id, Prescription.note.is_not(None)
            )
        ).all()
    )
    zone = _zone(athlete)
    out: list[tuple] = []
    for w in db.scalars(
        scoped(select(Workout), Workout, athlete).order_by(Workout.started_at, Workout.id)
    ):
        day = w.competition_date or w.started_at.astimezone(zone).date()
        if w.note:
            out.append((day, None, text["on_workout"], None, w.note, None))
        for b in blocks.get(w.id, []):
            name = kept[b.exercise_id].name
            coach = asked.get(b.prescription_id)
            if b.note or b.tags:
                tags = ", ".join(text["tags"].get(tag, tag) for tag in b.tags)
                out.append((day, name, text["on_exercise"], tags or None, b.note, coach))
            mine = sorted(sets.get(b.id, []), key=lambda s: (s.position, _side_order(s)))
            numbers = {p: n for n, p in enumerate(sorted({s.position for s in mine}), start=1)}
            for s in mine:
                if s.note:
                    where = text["on_set"].format(n=numbers[s.position])
                    if s.side:
                        where += f" ({text['sides'][s.side]})"
                    out.append((day, name, where, None, s.note, coach))
    out += [(None, kept[c.exercise_id].name, text["cue"], None, c.text, None) for c in cues]
    for i, row in enumerate(out, start=2):
        put_row(ws, i, row)


def _type(s: WorkoutSet, text) -> str:
    if s.set_type == "attempt" and s.attempt_result in text["results"]:
        return text["results"][s.attempt_result]
    return text["types"].get(s.set_type, s.set_type)


def _records(ws, rows: list[_Row], maxes, kept, weigh_ins, text) -> None:
    header = (*text["records_header"], *(text["reps"](n) for n in range(1, MAX_REP_COLUMNS + 1)))
    put_row(ws, 1, header, bold=True)
    ws.freeze_panes = "B2"
    history: dict[uuid.UUID, list[tuple[tm.LoggedSet, date]]] = {}
    for r in rows:
        exercise = kept[r.set.exercise_id]
        s = r.set
        logged = tm.LoggedSet(
            id=str(s.id),
            exercise_id=str(exercise.id),
            set_type=s.set_type,  # type: ignore[arg-type]
            load_kg=s.load_kg or 0.0,
            bodyweight_kg=s.bodyweight_kg,
            reps=s.reps,
            duration_s=s.duration_s,
            rpe=s.rpe,
            uncounted=s.uncounted,
            drop_step=s.drop_step,
            attempt_result=s.attempt_result,  # type: ignore[arg-type]
            side=s.side,  # type: ignore[arg-type]
            pair_key=f"{s.block_id}:{s.position}:{s.drop_step}",
        )
        history.setdefault(exercise.id, []).append((logged, r.day))
    reference = {}
    for m in maxes:
        reference.setdefault(kept[m.exercise_id].id, m.max_kg)

    by_id = {k.id: k for k in kept.values()}
    out = []
    for exercise_id in history.keys() | reference.keys():
        exercise = by_id[exercise_id]
        records, days = _engine(exercise, history.get(exercise_id, []), weigh_ins)
        best = records.best_e1rm
        reps = {r.reps: r.load_kg for r in records.rep_maxes}
        competition = records.competition_pr
        if best is None and not reps and competition is None and exercise_id not in reference:
            continue
        out.append(
            (
                exercise.name,
                reference.get(exercise_id),
                round(best.load_kg, 1) if best else None,
                days.get(best.set_id) if best else None,
                competition.load_kg if competition else None,
                *(reps.get(n) for n in range(1, MAX_REP_COLUMNS + 1)),
            )
        )
    out.sort(key=lambda row: (row[0].casefold(), row[0]))
    for i, row in enumerate(out, start=2):
        put_row(ws, i, row)
    widths(ws, 32, 16, 10, 12, 14, *([8] * MAX_REP_COLUMNS))


def _engine(exercise: _Kept, sets: list[tuple[tm.LoggedSet, date]], weigh_ins):
    """The engine's records over one Exercise's history, and each set's date."""
    days = {s.id: day for s, day in sets}
    paired = tm.pair_sides([s for s, _ in sets])
    counted = []
    for s in paired:
        s = replace(s, side=None)
        if exercise.load_kind in NEEDS_BODYWEIGHT and s.bodyweight_kg is None:
            bodyweight = _nearest(weigh_ins, days[s.id])
            if bodyweight is None:
                continue
            s = replace(s, bodyweight_kg=bodyweight)
        counted.append(s)
    return tm.personal_records(str(exercise.id), exercise.load_kind, counted), days


def filename(today: datetime) -> str:
    return f"oritank-journal-{today:%Y-%m-%d}.xlsx"
