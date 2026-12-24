"""The training a guest Account starts with. Every number here is invented.

It is built around the guest's own day, so the calendar, the wall of Sessions and the curves
look like the app in use: two months of Workouts, then a four-week Program in its third week,
with one Session missed and one planned today.
"""

import math
import uuid
from dataclasses import dataclass, field
from datetime import UTC, date, datetime, time, timedelta
from typing import Any
from zoneinfo import ZoneInfo

from sqlalchemy import select
from sqlalchemy.orm import Session

from oritank.catalog.models import Exercise
from oritank.health.models import HealthDay, WorkoutHeart
from oritank.models import Athlete
from oritank.programs.models import (
    AttemptPlan,
    DayEntry,
    Prescription,
    Program,
    ProgramSession,
    ProgramWeek,
    ReferenceMax,
)
from oritank.workouts.models import ExerciseNote, WeighIn, Workout, WorkoutBlock, WorkoutSet

# Shared catalog ids are deterministic (see oritank.catalog.seeding).
SQUAT = uuid.UUID("96510eda-7ec4-50ff-b9b0-7bfb81eba989")
PULL_UP = uuid.UUID("94b87104-6de2-50db-a7a2-e5c66e8692ef")
DIP = uuid.UUID("4dd83c27-aea0-5062-acf4-c430c90c4afe")
MUSCLE_UP = uuid.UUID("0d46227f-eff4-5abe-8b67-e5f532e50f7f")
PAUSE_SQUAT = uuid.UUID("2f65f6be-17d8-56de-8d7b-8b0ff9ff78fb")
ROW = uuid.UUID("7ca57bf2-fa8e-54e4-90fc-b4655681284c")
DEADLIFT = uuid.UUID("5b2a15d6-9992-55ee-a3b3-5d9e41faa56a")
LEG_RAISE = uuid.UUID("9e19bbba-a2d4-522a-969b-d513e71ab5ec")
PUSHDOWN = uuid.UUID("342888b5-bd3d-544c-92f7-28cc15bf5d65")

BODYWEIGHT = 78.0
MAXES = {SQUAT: 140.0, PULL_UP: 55.0, DIP: 75.0, MUSCLE_UP: 17.5}
ATTEMPTS = {
    MUSCLE_UP: (12.5, 16.25, 18.75),
    PULL_UP: (50.0, 55.0, 57.5),
    DIP: (67.5, 72.5, 77.5),
    SQUAT: (127.5, 135.0, 142.5),
}
HISTORY_WEEKS = 8
WATCH_DAYS = 70


@dataclass(frozen=True)
class Lift:
    """One line of a Session: a % of the Reference Max for the main lifts, else a fixed load."""

    exercise: uuid.UUID
    sets: int
    reps: int
    load: float | None = None  # an accessory's load
    of: uuid.UUID | None = None  # the max its % is taken from, when not its own
    drop: int = 0  # points under the week's % (over it when negative)
    amrap: bool = False


PERCENTS = (75, 80, 85, 90)
SETS = (5, 4, 4, 3)
REPS = (5, 4, 3, 2)
WEEKDAYS = (0, 2, 4, 5)

TEXT: dict[str, dict[str, Any]] = {
    "fr": {
        "program": "Bloc de démonstration",
        "competition": "Compétition de démonstration",
        "phases": ("Volume", "Intensité", "Intensité", "Affûtage"),
        "sessions": ("Squat et tractions", "Dips", "Muscle-up", "Tractions et dips"),
        "activity": "Vélo tranquille",
        "note": "Bonne vitesse, la dernière série était plus dure que prévu.",
        "coach": "Garde une rep en réserve sur chaque série.",
        "cues": {
            SQUAT: "Barre à la hauteur 14 du rack, pieds largeur d'épaules.",
            MUSCLE_UP: "Tirer vers les hanches, puis passer les coudes vite.",
        },
    },
    "en": {
        "program": "Demo block",
        "competition": "Demo competition",
        "phases": ("Volume", "Intensity", "Intensity", "Taper"),
        "sessions": ("Squat and pull-ups", "Dips", "Muscle-up", "Pull-ups and dips"),
        "activity": "Easy bike ride",
        "note": "Good bar speed, the last set was harder than planned.",
        "coach": "Keep one rep in reserve on every set.",
        "cues": {
            SQUAT: "Rack height 14, feet shoulder-width apart.",
            MUSCLE_UP: "Pull towards the hips, then turn the elbows over fast.",
        },
    },
}


def week_plan(week: int) -> tuple[tuple[Lift, ...], ...]:
    sets, reps = SETS[week], REPS[week]
    return (
        (Lift(SQUAT, sets, reps), Lift(PULL_UP, 4, reps), Lift(ROW, 3, 10, load=60)),
        (Lift(DIP, sets, reps), Lift(PUSHDOWN, 3, 12, load=25), Lift(LEG_RAISE, 3, 12)),
        (Lift(MUSCLE_UP, 5, 1, drop=-8), Lift(PAUSE_SQUAT, 3, 3, of=SQUAT, drop=10)),
        (
            Lift(PULL_UP, 3, 6, drop=10, amrap=True),
            Lift(DIP, 3, 6, drop=10),
            Lift(DEADLIFT, 3, 8, load=90),
        ),
    )


def percent(week: int, lift: Lift) -> int | None:
    return PERCENTS[week] - lift.drop if (lift.of or lift.exercise) in MAXES else None


def target(lift: Lift, share: float | None) -> float | None:
    """The load the phone would propose (``targetLoad`` in frontend/src/programs/logic.ts)."""
    if share is None:
        return lift.load
    best = MAXES[lift.of or lift.exercise]
    if lift.of is not None or lift.exercise == SQUAT:
        return round(best * share / 2.5) * 2.5
    return max(0.0, round(((BODYWEIGHT + best) * share - BODYWEIGHT) / 1.25) * 1.25)


@dataclass
class _Builder:
    athlete_id: uuid.UUID
    now: datetime
    tz: ZoneInfo
    known: set[uuid.UUID]
    rows: list[Any] = field(default_factory=list)

    def add[T](self, model: type[T], **values) -> T:
        """A row with its id now, so children can point at it before anything is written."""
        row = model(
            id=uuid.uuid4(),
            athlete_id=self.athlete_id,
            created_at=self.now,
            updated_at=self.now,
            **values,
        )
        self.rows.append(row)
        return row

    def workout(self, day: date, session: ProgramSession | None = None) -> Workout:
        started = datetime.combine(day, time(18), self.tz).astimezone(UTC)
        workout = self.add(
            Workout,
            started_at=started,
            finished_at=started + timedelta(minutes=70),
            session_id=session.id if session else None,
        )
        # A set every four minutes: the heart rate climbs, then comes down during the rest.
        samples = [
            [s, round(92 + s / 150 + 22 * abs(math.sin(s / 240 * math.pi / 2 + day.day)))]
            for s in range(0, 70 * 60, 120)
        ]
        rates = [bpm for _, bpm in samples]
        self.add(
            WorkoutHeart,
            workout_id=workout.id,
            avg_bpm=round(sum(rates) / len(rates)),
            max_bpm=max(rates),
            samples=samples,
        )
        return workout

    def night(self, day: date, days_ago: int) -> None:
        """An ordinary sleeper: seven hours or so, with a short night now and then."""
        wave = math.sin(days_ago * 1.7) + math.sin(days_ago * 0.45)
        slept = round(7.2 * 3600 + wave * 2400)
        self.add(
            HealthDay,
            day=day,
            sleep_s=slept,
            deep_s=round(slept * 0.17),
            rem_s=round(slept * 0.21),
            light_s=slept - round(slept * 0.17) - round(slept * 0.21),
            awake_s=900,
            sleep_score=round(76 + wave * 8),
            resting_bpm=round(54 - wave * 2 + days_ago / 35),
            body_battery=round(78 + wave * 9),
            steps=round(8200 + wave * 1900 + (days_ago * 137) % 700),
        )

    def block(
        self,
        workout: Workout,
        position: int,
        lift: Lift,
        load: float | None,
        rx: Prescription | None = None,
        **extra,
    ) -> None:
        if lift.exercise not in self.known:
            return
        block = self.add(
            WorkoutBlock,
            workout_id=workout.id,
            position=position,
            exercise_id=lift.exercise,
            prescription_id=rx.id if rx else None,
            **extra,
        )
        for i in range(lift.sets):
            last = i == lift.sets - 1
            amrap = lift.amrap and last
            self.add(
                WorkoutSet,
                block_id=block.id,
                exercise_id=lift.exercise,
                position=i,
                set_type="amrap" if amrap else "working",
                load_kg=load,
                reps=lift.reps + 2 if amrap else lift.reps,
                rpe=min(9.5, 7.5 + i * 0.5),
                done_at=workout.started_at + timedelta(minutes=5 + position * 20 + i * 4),
                bodyweight_kg=BODYWEIGHT if lift.exercise in (PULL_UP, DIP, MUSCLE_UP) else None,
            )


def fill(db: Session, athlete: Athlete, now: datetime) -> None:
    """Add the demo training to a new Athlete. The caller commits."""
    text = TEXT.get(athlete.language, TEXT["fr"])
    tz = ZoneInfo(athlete.timezone)
    today = now.astimezone(tz).date()
    used = {lift.exercise for week in range(4) for plan in week_plan(week) for lift in plan}
    known = set(db.scalars(select(Exercise.id).where(Exercise.id.in_(used))))
    b = _Builder(athlete.id, now, tz, known)
    start = today - timedelta(days=today.weekday() + 14)  # the Monday two weeks ago

    _history(b, start)
    _program(b, start, today, text)
    for weeks_ago in range(HISTORY_WEEKS + 2, -1, -1):
        b.add(
            WeighIn,
            measured_on=today - timedelta(weeks=weeks_ago),
            bodyweight_kg=BODYWEIGHT + (weeks_ago % 3) * 0.3,
        )
    for days_ago in range(WATCH_DAYS):
        b.night(today - timedelta(days=days_ago), days_ago)
    for exercise, cue in text["cues"].items():
        if exercise in known:
            b.add(ExerciseNote, exercise_id=exercise, text=cue)
    b.add(DayEntry, day=today + timedelta(days=1), kind="activity", title=text["activity"])
    # Parents first: the models declare no relationships for the unit of work to sort by.
    parents = (Program, ProgramWeek, ProgramSession, Prescription, Workout, WorkoutBlock)
    for model in parents:
        db.add_all([row for row in b.rows if type(row) is model])
        db.flush()
    db.add_all([row for row in b.rows if type(row) not in parents])
    db.flush()


def _history(b: _Builder, start: date) -> None:
    """Two Workouts a week before the Program, a little heavier each time."""
    for week in range(HISTORY_WEEKS):
        share = 0.70 + 0.015 * week
        # Body weight is most of a muscle-up: under 82 % of the total there is nothing to add.
        skill = 0.86 + 0.01 * week
        monday = start - timedelta(weeks=HISTORY_WEEKS - week)
        for offset, lifts in ((1, (SQUAT, PULL_UP)), (4, (DIP, MUSCLE_UP))):
            workout = b.workout(monday + timedelta(days=offset))
            for position, exercise in enumerate(lifts):
                lift = Lift(exercise, 3, 2 if exercise == MUSCLE_UP else 5)
                b.block(
                    workout, position, lift, target(lift, skill if exercise == MUSCLE_UP else share)
                )


def _program(b: _Builder, start: date, today: date, text: dict[str, Any]) -> None:
    program = b.add(
        Program,
        name=text["program"],
        active=True,
        competition_name=text["competition"],
        competition_date=start + timedelta(days=5 * 7 - 1),
    )
    missed = (1, 2)  # week 2, Session 3
    planned_today = False
    for w in range(4):
        week = b.add(ProgramWeek, program_id=program.id, position=w, phase=text["phases"][w])
        for s, plan in enumerate(week_plan(w)):
            day = start + timedelta(weeks=w, days=WEEKDAYS[s])
            if day >= today and not planned_today:
                day, planned_today = today, True  # always one to start right away
            session = b.add(
                ProgramSession,
                week_id=week.id,
                position=s,
                weekday=WEEKDAYS[s],
                name=text["sessions"][s],
                planned_on=day,
            )
            done = day < today and (w, s) != missed
            workout = b.workout(day, session) if done else None
            for position, lift in enumerate(plan):
                if lift.exercise not in b.known:
                    continue
                share = percent(w, lift)
                rx = b.add(
                    Prescription,
                    session_id=session.id,
                    position=position,
                    exercise_id=lift.exercise,
                    sets=lift.sets,
                    reps_min=lift.reps,
                    amrap=lift.amrap,
                    percent_min=share if lift.of is None else None,
                    load_kg=target(lift, share / 100 if share else None)
                    if lift.of or share is None
                    else None,
                    note=text["coach"] if (s, position) == (0, 0) else None,
                )
                if workout is not None:
                    load = target(lift, share / 100 if share else None)
                    noted = (w, s, position) == (1, 0, 0)
                    extra = {"note": text["note"], "tags": ["hard"]} if noted else {"tags": []}
                    b.block(workout, position, lift, load, rx, **extra)
    for exercise, best in MAXES.items():
        if exercise in b.known:
            b.add(ReferenceMax, exercise_id=exercise, max_kg=best)
    for position, (exercise, (opener, second, third)) in enumerate(ATTEMPTS.items()):
        if exercise in b.known:
            b.add(
                AttemptPlan,
                program_id=program.id,
                exercise_id=exercise,
                position=position,
                opener_kg=opener,
                second_kg=second,
                third_kg=third,
            )
