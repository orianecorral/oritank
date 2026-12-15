"""The shared PR and e1RM vectors, run against the Python implementation.

The same file drives frontend/src/lib/training-math.test.ts, so both sides agree.
"""

import json
from dataclasses import asdict
from pathlib import Path

import pytest

from oritank.training_math import (
    RTS_RPE_CHART,
    LoggedSet,
    competition_total,
    e1rm,
    personal_records,
    rts_percent,
)

VECTORS = json.loads(
    (Path(__file__).resolve().parents[2] / "shared" / "training-math" / "vectors.json").read_text(
        encoding="utf-8"
    )
)
TOLERANCE = 1e-3


def _close(actual, expected):
    """Deep equality with a float tolerance."""
    if isinstance(expected, dict):
        assert isinstance(actual, dict)
        assert actual.keys() == expected.keys()
        for key in expected:
            _close(actual[key], expected[key])
    elif isinstance(expected, list):
        assert isinstance(actual, list)
        assert len(actual) == len(expected)
        for a, e in zip(actual, expected, strict=True):
            _close(a, e)
    elif isinstance(expected, int | float) and not isinstance(expected, bool):
        assert actual == pytest.approx(expected, abs=TOLERANCE)
    else:
        assert actual == expected


def _ids(group):
    return [v["name"] for v in group]


CHART_CELLS = [
    (float(rpe), reps, percent)
    for rpe, row in VECTORS["rts_rpe_chart"]["rows"].items()
    for reps, percent in enumerate(row, start=1)
]


@pytest.mark.parametrize(("rpe", "reps", "percent"), CHART_CELLS)
def test_rts_chart_cell(rpe, reps, percent):
    assert rts_percent(reps, rpe) == percent


def test_rts_chart_has_exactly_the_shared_rows():
    shared = {float(rpe): row for rpe, row in VECTORS["rts_rpe_chart"]["rows"].items()}
    assert {rpe: list(row) for rpe, row in RTS_RPE_CHART.items()} == shared


@pytest.mark.parametrize("vector", VECTORS["e1rm"], ids=_ids(VECTORS["e1rm"]))
def test_e1rm(vector):
    result = e1rm(vector["load_kind"], LoggedSet(**vector["set"]))
    _close(None if result is None else asdict(result), vector["expected"])


@pytest.mark.parametrize("vector", VECTORS["e1rm_errors"], ids=_ids(VECTORS["e1rm_errors"]))
def test_e1rm_rejects(vector):
    with pytest.raises(ValueError):
        e1rm(vector["load_kind"], LoggedSet(**vector["set"]))


@pytest.mark.parametrize(
    "vector", VECTORS["personal_records"], ids=_ids(VECTORS["personal_records"])
)
def test_personal_records(vector):
    sets = [LoggedSet(**s) for s in vector["sets"]]
    result = personal_records(vector["exercise_id"], vector["load_kind"], sets)
    _close(asdict(result), vector["expected"])


@pytest.mark.parametrize(
    "vector", VECTORS["competition_total"], ids=_ids(VECTORS["competition_total"])
)
def test_competition_total(vector):
    sets = [LoggedSet(**s) for s in vector["sets"]]
    _close(asdict(competition_total(vector["lifts"], sets)), vector["expected"])


def test_unknown_load_kind_is_rejected():
    with pytest.raises(ValueError):
        e1rm("magic", LoggedSet(id="x", exercise_id="ex", set_type="working", load_kg=1, reps=1))


@pytest.mark.parametrize("reps", [0, 11])
def test_rts_percent_rejects_reps_outside_the_chart(reps):
    with pytest.raises(ValueError):
        rts_percent(reps, 8)
