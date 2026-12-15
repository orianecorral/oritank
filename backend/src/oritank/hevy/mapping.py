"""Map a Hevy export onto the logging model (#37). Pure: no database, no clock.

* A Hevy workout becomes a Workout; its title, description, exercise notes and the sets marked
  ``failure`` become the Workout note (decision H3).
* Each exercise is one block. Exercises sharing a ``superset_id`` (two or more) are one
  Superset; a round is a set position, so rounds match by set order.
* ``warmup`` → warm-up; ``normal`` and ``failure`` → working. A run of ``dropset`` rows and the
  set before them are one Drop Set: one position, ``drop_step`` 0, 1, 2…
* ``weight_kg`` is stored as ``load_kg`` as it is: its meaning (bar kg, added kg, assistance)
  comes from the Exercise's load kind, which the Athlete checks on the review screen.
* ``duration_seconds`` is kept, so timed sets import as timed. A set with a distance is cardio:
  skipped. Every skipped or changed thing is a report line.
"""

import datetime as dt
from collections import Counter
from dataclasses import dataclass, field
from zoneinfo import ZoneInfo

from oritank.hevy.schema import Export, HevyExercise, HevySet, HevyWorkout

MAX_NOTE = 2000
MAX_DROP_STEP = 19
MAX_LOAD_KG = 1000.0
MAX_REPS = 999
MAX_DURATION_S = 86_400.0

_LOAD_KINDS = {
    "weight_reps": "external",
    "reps_only": "bodyweight",
    "bodyweight_reps": "bodyweight",
    "bodyweight_weighted": "weighted_bodyweight",
    "bodyweight_assisted": "assisted",
    "bodyweight_assisted_reps": "assisted",
    "duration": "timed",
    "weight_duration": "timed",
}

_FAILURE = {
    "fr": "{exercise}, série {n} : à l'échec",
    "en": "{exercise}, set {n}: to failure",
}
_EXERCISE_NOTE = {"fr": "{exercise} : {note}", "en": "{exercise}: {note}"}


def suggested_load_kind(hevy_type: str | None) -> str | None:
    """The load kind a Hevy exercise type points to; None when Hevy's type does not say."""
    return _LOAD_KINDS.get(hevy_type or "")


@dataclass(frozen=True)
class ReportItem:
    """One kind of thing skipped or changed, for one workout and exercise, with how many."""

    code: str
    workout: str | None = None
    date: dt.date | None = None
    exercise: str | None = None
    count: int = 1


@dataclass
class PlannedSet:
    position: int
    set_type: str
    drop_step: int
    load_kg: float | None
    reps: int | None
    duration_s: float | None
    rpe: float | None


@dataclass
class PlannedBlock:
    title: str
    group: int | None  # the Hevy superset id, when two or more exercises share it
    sets: list[PlannedSet]


@dataclass
class PlannedWorkout:
    hevy_id: str
    title: str
    started_at: dt.datetime
    finished_at: dt.datetime | None
    local_date: dt.date
    note: str
    blocks: list[PlannedBlock]
    report: list[ReportItem] = field(default_factory=list)

    @property
    def set_count(self) -> int:
        return sum(len(b.sets) for b in self.blocks)


@dataclass
class ExerciseInfo:
    """One distinct exercise title, for the review screen."""

    title: str
    hevy_type: str | None
    suggested_load_kind: str | None
    sets: int = 0
    workouts: int = 0


@dataclass
class Plan:
    workouts: list[PlannedWorkout]
    exercises: list[ExerciseInfo]
    # Lines that belong to no imported workout: routines, duplicates, workouts with nothing left.
    report: list[ReportItem]


class _Report:
    """Counts report lines per (code, exercise), in the order they first appear."""

    def __init__(self) -> None:
        self.counts: Counter[tuple[str, str | None]] = Counter()

    def add(self, code: str, exercise: str | None = None) -> None:
        self.counts[(code, exercise)] += 1

    def items(self, workout: str, day: dt.date) -> list[ReportItem]:
        return [
            ReportItem(code, workout, day, exercise, n)
            for (code, exercise), n in self.counts.items()
        ]


def _ordered[T: (HevyExercise, HevySet)](items: list[T]) -> list[T]:
    """By Hevy's ``index`` when given, else as in the file."""
    keyed = enumerate(items)
    return [
        item for _, item in sorted(keyed, key=lambda p: (p[1].index is None, p[1].index or 0, p[0]))
    ]


def _valid_rpe(value: float | None) -> bool:
    return value is not None and 6 <= value <= 10 and (value * 2).is_integer()


def _in_range(s: HevySet) -> bool:
    return (
        (s.weight_kg is None or 0 <= s.weight_kg <= MAX_LOAD_KG)
        and (s.reps is None or 0 <= s.reps <= MAX_REPS)
        and (s.duration_seconds is None or 0 <= s.duration_seconds <= MAX_DURATION_S)
    )


def _sets(exercise: HevyExercise, report: _Report, failures: list[int]) -> list[PlannedSet]:
    planned: list[PlannedSet] = []
    title = exercise.title
    for s in _ordered(exercise.sets):
        if s.distance_meters is not None:
            report.add("cardio_set", title)
            continue
        if s.weight_kg is None and s.reps is None and s.duration_seconds is None:
            report.add("empty_set", title)
            continue
        if not _in_range(s):
            report.add("out_of_range", title)
            continue
        rpe = s.rpe if _valid_rpe(s.rpe) else None
        if s.rpe is not None and rpe is None:
            report.add("rpe_dropped", title)
        values = dict(load_kg=s.weight_kg, reps=s.reps, duration_s=s.duration_seconds, rpe=rpe)
        if s.type == "dropset" and planned:
            last = planned[-1]
            if last.drop_step >= MAX_DROP_STEP:
                report.add("drop_too_long", title)
                continue
            last.set_type = "drop"
            planned.append(PlannedSet(last.position, "drop", last.drop_step + 1, **values))
            continue
        position = planned[-1].position + 1 if planned else 0
        if s.type == "dropset":
            set_type = "drop"
        elif s.type == "warmup":
            set_type = "warmup"
        else:
            if s.type not in ("normal", "failure"):
                report.add("unknown_set_type", title)
            set_type = "working"
        if s.type == "failure":
            failures.append(position + 1)
        planned.append(PlannedSet(position, set_type, 0, **values))
    return planned


def _note(workout: HevyWorkout, lines: list[str]) -> tuple[str, bool]:
    parts = [workout.title, (workout.description or "").strip(), *lines]
    note = "\n".join(p for p in parts if p)
    if len(note) <= MAX_NOTE:
        return note, False
    return note[: MAX_NOTE - 1] + "…", True


def _workout(w: HevyWorkout, tz: ZoneInfo, language: str) -> PlannedWorkout:
    report = _Report()
    lines: list[str] = []
    blocks: list[PlannedBlock] = []
    failure = _FAILURE.get(language, _FAILURE["en"])
    exercise_note = _EXERCISE_NOTE.get(language, _EXERCISE_NOTE["en"])
    for exercise in _ordered(w.exercises):
        failures: list[int] = []
        sets = _sets(exercise, report, failures)
        if not sets:
            continue
        if exercise.notes and exercise.notes.strip():
            lines.append(exercise_note.format(exercise=exercise.title, note=exercise.notes.strip()))
        lines += [failure.format(exercise=exercise.title, n=n) for n in dict.fromkeys(failures)]
        blocks.append(PlannedBlock(exercise.title, exercise.superset_id, sets))
    sizes = Counter(b.group for b in blocks if b.group is not None)
    for b in blocks:
        if b.group is not None and sizes[b.group] < 2:
            b.group = None
    note, cut = _note(w, lines)
    if cut:
        report.add("note_truncated")
    finished = w.end_time if w.end_time is not None and w.end_time >= w.start_time else None
    day = w.start_time.astimezone(tz).date()
    return PlannedWorkout(
        hevy_id=w.id,
        title=w.title,
        started_at=w.start_time,
        finished_at=finished,
        local_date=day,
        note=note,
        blocks=blocks,
        report=report.items(w.title, day),
    )


def plan(export: Export, tz: ZoneInfo, language: str) -> Plan:
    """Every workout of the export, mapped; what cannot be imported goes to the report."""
    report: list[ReportItem] = []
    if export.routines:
        report.append(ReportItem("routines", count=export.routines))
    workouts: list[PlannedWorkout] = []
    seen: set[str] = set()
    infos: dict[str, ExerciseInfo] = {}
    for w in export.workouts:
        if w.id in seen:
            report.append(
                ReportItem("duplicate_workout", w.title, w.start_time.astimezone(tz).date())
            )
            continue
        seen.add(w.id)
        planned = _workout(w, tz, language)
        if not planned.blocks:
            report += planned.report
            report.append(ReportItem("empty_workout", planned.title, planned.local_date))
            continue
        workouts.append(planned)
        templates = {e.title: e.exercise_template_id for e in w.exercises}
        for block in planned.blocks:
            info = infos.get(block.title)
            if info is None:
                hevy_type = export.templates.get(templates.get(block.title) or "")
                info = infos[block.title] = ExerciseInfo(
                    block.title, hevy_type, suggested_load_kind(hevy_type)
                )
            info.sets += len(block.sets)
            info.workouts += 1
    for info in infos.values():
        if info.suggested_load_kind is None and info.hevy_type is None:
            info.suggested_load_kind = _guess(workouts, info.title)
    return Plan(workouts, list(infos.values()), report)


def _guess(workouts: list[PlannedWorkout], title: str) -> str | None:
    """Without Hevy's type, only an exercise logged with durations alone is clearly timed."""
    sets = [s for w in workouts for b in w.blocks if b.title == title for s in b.sets]
    if all(s.duration_s is not None and s.reps is None for s in sets):
        return "timed"
    return None
