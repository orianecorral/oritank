"""PR and e1RM engine: pure functions, no database access.

The TypeScript twin is ``frontend/src/lib/training-math.ts``. Both must pass the shared vectors in
``shared/training-math/vectors.json``; change the three together.

Formulas
--------
* **Total mass** of a set, by load kind (``load_kg`` is what the set stores):

  - external: ``load_kg`` (the bar);
  - weighted bodyweight: ``bodyweight_kg + load_kg`` (added kg);
  - assisted: ``bodyweight_kg - load_kg`` (assistance kg);
  - bodyweight only: ``bodyweight_kg``;
  - timed: no e1RM.

* **e1RM on total mass**, only for sets of 1-10 reps:

  - with an RPE (6-10 in half steps): ``total * 100 / RTS_RPE_CHART[rpe][reps - 1]``;
  - without: Epley, ``total * (1 + reps / 30)``, except that 1 rep is the load itself (so a
    single matches the chart's 100% at RPE 10 instead of being inflated by 3.3%).

  It is shown back as load: ``total`` (external), ``total - bodyweight`` (weighted bodyweight and
  bodyweight only), or ``bodyweight - total`` as assistance (assisted; a negative value means
  added load would be needed). The bodyweight is the one stored on that set.

* **Training PR** for one Exercise: the heaviest ``load_kg`` per rep count 1-10 (least
  assistance for assisted Exercises; load 0 for bodyweight only), plus the best e1RM, chosen on
  total mass. Warm-ups, Uncounted Sets, Drop Set steps after the first (``drop_step > 0``) and
  sets of other Exercises (a Variation is another Exercise) never count. Competition Attempts
  are not Training PRs, but Good Lifts feed the best e1RM.
* **Competition PR:** the heaviest Good Lift.
* **Total** of one Competition: the heaviest Good Lift per Competition Lift of its Ruleset,
  summed only when every lift has one (``competition_total``).
* **Timed Exercises:** the longest hold per load.
* **Unilateral sets** are two rows, ``side`` "left" and "right", sharing a ``pair_key`` (the
  block and position). ``pair_sides`` folds each pair into its weaker side (fewest reps; on a
  tie the higher RPE, then left) before PRs and e1RM; the pair is Uncounted if either side is.
  A pair missing a side is dropped: one side alone does not say what the weaker side did.

Ties go to the earliest set; callers pass sets oldest first. Floats are not rounded here:
rounding for display belongs to the interface.

RTS RPE chart
-------------
``RTS_RPE_CHART`` is the RPE chart published by Reactive Training Systems (Mike Tuchscherer) as
widely reproduced: percent of 1RM for 1-10 reps at RPE 6.5-10. The RPE 6 row follows the chart's
own rule that half an RPE step is half a rep in reserve (RPE 6 at n reps = RPE 10 at n + 4 reps).
"""

from __future__ import annotations

from dataclasses import dataclass, field, replace
from typing import Literal

LoadKind = Literal["external", "weighted_bodyweight", "assisted", "bodyweight", "timed"]
SetType = Literal["warmup", "working", "amrap", "drop", "attempt"]

LOAD_KINDS: frozenset[str] = frozenset(
    {"external", "weighted_bodyweight", "assisted", "bodyweight", "timed"}
)
MIN_REPS = 1
MAX_REPS = 10

# Percent of 1RM; index 0 is 1 rep. Source: RTS RPE chart (see module docstring).
RTS_RPE_CHART: dict[float, tuple[float, ...]] = {
    10.0: (100.0, 95.5, 92.2, 89.2, 86.3, 83.7, 81.1, 78.6, 76.2, 73.9),
    9.5: (97.8, 93.9, 90.7, 87.8, 85.0, 82.4, 79.9, 77.4, 75.1, 72.3),
    9.0: (95.5, 92.2, 89.2, 86.3, 83.7, 81.1, 78.6, 76.2, 73.9, 70.7),
    8.5: (93.9, 90.7, 87.8, 85.0, 82.4, 79.9, 77.4, 75.1, 72.3, 69.4),
    8.0: (92.2, 89.2, 86.3, 83.7, 81.1, 78.6, 76.2, 73.9, 70.7, 68.0),
    7.5: (90.7, 87.8, 85.0, 82.4, 79.9, 77.4, 75.1, 72.3, 69.4, 66.7),
    7.0: (89.2, 86.3, 83.7, 81.1, 78.6, 76.2, 73.9, 70.7, 68.0, 65.3),
    6.5: (87.8, 85.0, 82.4, 79.9, 77.4, 75.1, 72.3, 69.4, 66.7, 64.0),
    6.0: (86.3, 83.7, 81.1, 78.6, 76.2, 73.9, 70.7, 68.0, 65.3, 62.6),
}


@dataclass(frozen=True)
class LoggedSet:
    """One logged set, or one step of a Drop Set, or one Competition Attempt."""

    id: str
    exercise_id: str
    set_type: SetType
    load_kg: float = 0.0
    bodyweight_kg: float | None = None
    reps: int | None = None
    duration_s: float | None = None
    rpe: float | None = None
    uncounted: bool = False
    drop_step: int = 0
    attempt_result: Literal["good", "no"] | None = None
    side: Literal["left", "right"] | None = None
    pair_key: str | None = None


@dataclass(frozen=True)
class E1rm:
    total_kg: float
    load_kg: float  # shown back as added load (or assistance, for assisted Exercises)


@dataclass(frozen=True)
class RepMax:
    reps: int
    load_kg: float
    set_id: str


@dataclass(frozen=True)
class BestE1rm:
    set_id: str
    total_kg: float
    load_kg: float


@dataclass(frozen=True)
class CompetitionPr:
    set_id: str
    load_kg: float


@dataclass(frozen=True)
class LongestHold:
    load_kg: float
    duration_s: float
    set_id: str


@dataclass(frozen=True)
class PersonalRecords:
    rep_maxes: list[RepMax] = field(default_factory=list)
    best_e1rm: BestE1rm | None = None
    competition_pr: CompetitionPr | None = None
    longest_holds: list[LongestHold] = field(default_factory=list)


def pair_sides(sets: list[LoggedSet]) -> list[LoggedSet]:
    """Fold each left/right pair into one set: its weaker side. Order follows the first row."""
    groups: dict[str, dict[str, LoggedSet]] = {}
    for s in sets:
        if s.side is not None:
            groups.setdefault(s.pair_key or s.id, {})[s.side] = s
    out: list[LoggedSet] = []
    seen: set[str] = set()
    for s in sets:
        if s.side is None:
            out.append(s)
            continue
        key = s.pair_key or s.id
        pair = groups[key]
        if key in seen or len(pair) < 2:
            continue
        seen.add(key)
        left, right = pair["left"], pair["right"]
        weaker = left if _side_rank(left) <= _side_rank(right) else right
        out.append(replace(weaker, side=None, uncounted=left.uncounted or right.uncounted))
    return out


def _side_rank(s: LoggedSet) -> tuple[int, float]:
    return (s.reps or 0, -(s.rpe or 0.0))


def rts_percent(reps: int, rpe: float) -> float:
    """Percent of 1RM for ``reps`` (1-10) at ``rpe`` (6-10, half steps) from the RTS chart."""
    if not MIN_REPS <= reps <= MAX_REPS:
        raise ValueError(f"reps must be {MIN_REPS}-{MAX_REPS}, got {reps}")
    return RTS_RPE_CHART[_check_rpe(rpe)][reps - 1]


def e1rm(load_kind: str, s: LoggedSet) -> E1rm | None:
    """The set's e1RM, or None when it has none (timed, or reps outside 1-10)."""
    _check_load_kind(load_kind)
    if s.rpe is not None:
        _check_rpe(s.rpe)
    if load_kind == "timed" or s.reps is None or not MIN_REPS <= s.reps <= MAX_REPS:
        return None
    total = _total_mass(load_kind, s)
    if s.rpe is not None:
        estimate = total * 100 / rts_percent(s.reps, s.rpe)
    elif s.reps == 1:
        estimate = total
    else:
        estimate = total * (1 + s.reps / 30)
    return E1rm(total_kg=estimate, load_kg=_shown_load(load_kind, estimate, s))


def personal_records(exercise_id: str, load_kind: str, sets: list[LoggedSet]) -> PersonalRecords:
    """Training PR, Competition PR and longest holds for one Exercise. Sets go oldest first."""
    _check_load_kind(load_kind)
    rep_maxes: dict[int, RepMax] = {}
    best: BestE1rm | None = None
    competition: CompetitionPr | None = None
    holds: dict[float, LongestHold] = {}

    for s in sets:
        if s.exercise_id != exercise_id or not _counts(s):
            continue
        is_attempt = s.set_type == "attempt"
        if is_attempt and (competition is None or s.load_kg > competition.load_kg):
            competition = CompetitionPr(set_id=s.id, load_kg=s.load_kg)

        if load_kind == "timed":
            if is_attempt or s.duration_s is None:
                continue
            held = holds.get(s.load_kg)
            if held is None or s.duration_s > held.duration_s:
                holds[s.load_kg] = LongestHold(s.load_kg, s.duration_s, s.id)
            continue

        estimate = e1rm(load_kind, s)
        if estimate is None:
            continue
        if best is None or estimate.total_kg > best.total_kg:
            best = BestE1rm(s.id, estimate.total_kg, estimate.load_kg)

        if is_attempt:
            continue
        reps = s.reps
        assert reps is not None  # e1rm() returned a value, so reps is 1-10
        current = rep_maxes.get(reps)
        if current is None or _beats(load_kind, s.load_kg, current.load_kg):
            rep_maxes[reps] = RepMax(reps, s.load_kg, s.id)

    return PersonalRecords(
        rep_maxes=[rep_maxes[r] for r in sorted(rep_maxes)],
        best_e1rm=best,
        competition_pr=competition,
        longest_holds=[holds[load] for load in sorted(holds)],
    )


@dataclass(frozen=True)
class CompetitionTotal:
    # Per Competition Lift of the Ruleset, in its order: the heaviest Good Lift, or None.
    lifts: list[CompetitionPr | None]
    # Their sum, only when every lift has a Good Lift (a bomb-out has no Total).
    total_kg: float | None


def competition_total(lifts: list[list[str]], sets: list[LoggedSet]) -> CompetitionTotal:
    """The Total of one Competition: ``lifts`` lists, per Competition Lift of the Ruleset, the
    Exercises that may fill it (Pull: pull-up or chin-up); ``sets`` are that Competition's."""
    best: list[CompetitionPr | None] = [None] * len(lifts)
    for s in sets:
        if s.set_type != "attempt" or not _counts(s):
            continue
        for i, exercises in enumerate(lifts):
            current = best[i]
            if s.exercise_id in exercises and (current is None or s.load_kg > current.load_kg):
                best[i] = CompetitionPr(set_id=s.id, load_kg=s.load_kg)
    done = [b.load_kg for b in best if b is not None]
    total = sum(done) if lifts and len(done) == len(lifts) else None
    return CompetitionTotal(lifts=best, total_kg=total)


def _counts(s: LoggedSet) -> bool:
    if s.uncounted or s.set_type == "warmup":
        return False
    if s.set_type == "drop" and s.drop_step > 0:
        return False
    if s.set_type == "attempt" and s.attempt_result != "good":
        return False
    return True


def _beats(load_kind: str, load: float, record: float) -> bool:
    return load < record if load_kind == "assisted" else load > record


def _total_mass(load_kind: str, s: LoggedSet) -> float:
    if load_kind == "external":
        return s.load_kg
    bodyweight = _bodyweight(s)
    if load_kind == "weighted_bodyweight":
        return bodyweight + s.load_kg
    if load_kind == "assisted":
        return bodyweight - s.load_kg
    return bodyweight  # bodyweight only


def _shown_load(load_kind: str, total: float, s: LoggedSet) -> float:
    if load_kind == "external":
        return total
    if load_kind == "assisted":
        return _bodyweight(s) - total
    return total - _bodyweight(s)


def _bodyweight(s: LoggedSet) -> float:
    if s.bodyweight_kg is None:
        raise ValueError(f"set {s.id} needs a bodyweight")
    return s.bodyweight_kg


def _check_rpe(rpe: float) -> float:
    rpe = float(rpe)
    if rpe not in RTS_RPE_CHART:
        raise ValueError(f"RPE must be 6-10 in half steps, got {rpe}")
    return rpe


def _check_load_kind(load_kind: str) -> None:
    if load_kind not in LOAD_KINDS:
        raise ValueError(f"unknown load kind {load_kind!r}")
