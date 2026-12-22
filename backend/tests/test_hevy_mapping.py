"""Hevy history import (#37): reading the export and mapping it onto the logging model."""

import copy
import json
from datetime import UTC, date, datetime
from pathlib import Path
from zoneinfo import ZoneInfo

import pytest

from oritank.hevy import mapping, schema

FIXTURE = Path(__file__).parent / "fixtures" / "hevy_export.json"
PARIS = ZoneInfo("Europe/Paris")


def raw() -> dict:
    return json.loads(FIXTURE.read_text(encoding="utf-8"))


def plan(data=None, language="fr") -> mapping.Plan:
    return mapping.plan(schema.parse_export(raw() if data is None else data), PARIS, language)


def workout(title, sets) -> dict:
    """A minimal invented Hevy workout with one exercise."""
    return {
        "id": f"w-{title}",
        "title": title,
        "start_time": "2026-02-02T10:00:00Z",
        "exercises": [{"title": "Test Lift", "sets": sets}],
    }


def one_block(sets) -> mapping.PlannedBlock:
    [w] = plan({"workouts": [workout("t", sets)]}).workouts
    [block] = w.blocks
    return block


def rows(block) -> list[tuple]:
    return [(s.position, s.set_type, s.drop_step, s.load_kg, s.reps) for s in block.sets]


# --- input shapes ------------------------------------------------------------------------------


def test_the_three_input_shapes_read_the_same_workouts():
    page = raw()
    as_list = page["workouts"]
    as_pages = [
        {"page": 1, "workouts": page["workouts"][:2]},
        {"page": 2, "workouts": page["workouts"][2:]},
    ]
    ids = [w.id for w in schema.parse_export(page).workouts]
    assert ids == [w["id"] for w in as_list]
    assert [w.id for w in schema.parse_export(as_list).workouts] == ids
    assert [w.id for w in schema.parse_export(as_pages).workouts] == ids


def test_templates_routines_and_unknown_keys():
    export = schema.parse_export(raw())
    assert export.templates["0000000B"] == "bodyweight_weighted"
    assert export.routines == 1
    # `media`, `created_at`, `custom_metric`, `_comment`… are Hevy's or ours: ignored.
    assert export.workouts[0].exercises[0].sets[0].weight_kg == 40


@pytest.mark.parametrize(
    "data",
    [
        "a string",
        42,
        {"nothing": []},
        [{"title": "no id", "start_time": "2026-01-01T00:00:00Z", "exercises": []}],
        {"workouts": [{"id": "x", "title": "t", "start_time": "not a date", "exercises": []}]},
        {
            "workouts": [
                {"id": "x", "title": "t", "start_time": "2026-01-01T00:00:00", "exercises": []}
            ]
        },
        {"workouts": [workout("t", [{"type": "normal", "reps": "five"}])]},
        {"workouts": [workout("t", [{"type": "normal", "reps": 5.5}])]},
        {"workouts": [workout("t", [{"type": "normal", "weight_kg": True}])]},
        {"workouts": [workout("t", [{"type": "x" * 100, "reps": 5}])]},
        {"workouts": [workout("", [])]},
        {"workouts": [workout("t" * 201, [])]},
        {"workouts": [workout("t", [{"type": "normal"}] * 201)]},
        [[]],
    ],
)
def test_a_malformed_export_is_refused(data):
    with pytest.raises(schema.ExportRefused) as refused:
        schema.parse_export(data)
    assert refused.value.code == "invalid_export"


def test_a_refusal_lists_where_never_the_input():
    data = {"workouts": [workout("t", [{"type": "normal", "reps": "secret text"}])]}
    with pytest.raises(schema.ExportRefused) as refused:
        schema.parse_export(data)
    assert "secret" not in json.dumps(refused.value.errors)
    assert refused.value.errors[0]["loc"][:2] == ["workouts", 0]


def test_too_many_workouts_are_refused(monkeypatch):
    monkeypatch.setattr(schema, "MAX_WORKOUTS", 2)
    with pytest.raises(schema.ExportRefused):
        schema.parse_export(raw())


# --- workouts, dates and notes -----------------------------------------------------------------


def test_workouts_keep_their_times_and_local_dates():
    lower, mixed = plan().workouts
    assert lower.hevy_id == "00000000-0000-4000-8000-0000000000a1"
    assert lower.started_at == datetime(2026, 1, 5, 17, 30, tzinfo=UTC)
    assert lower.finished_at == datetime(2026, 1, 5, 18, 45, tzinfo=UTC)
    # 22:30 UTC on the night summer time starts is already the next day in Paris.
    assert mixed.local_date == date(2026, 3, 30)


def test_notes_stay_with_what_they_are_about():
    lower = plan().workouts[0]
    assert lower.note == ("Lower test day\nInvented description\nTest Squat, série 4 : à l'échec")
    assert next(b for b in lower.blocks if b.title == "Test Squat").note == "Invented exercise note"
    assert plan(language="en").workouts[0].note.endswith("Test Squat, set 4: to failure")


def test_a_long_note_is_cut_and_reported():
    data = {
        "workouts": [dict(workout("t", [{"type": "normal", "reps": 5}]), description="d" * 5000)]
    }
    w = plan(data).workouts[0]
    assert len(w.note) == mapping.MAX_NOTE
    assert w.note.endswith("…")
    assert [r.code for r in w.report] == ["note_truncated"]


def test_a_long_exercise_note_is_cut_and_reported():
    data = {"workouts": [workout("t", [{"type": "normal", "reps": 5}])]}
    data["workouts"][0]["exercises"][0]["notes"] = "n" * 5000
    w = plan(data).workouts[0]
    assert len(w.blocks[0].note) == mapping.MAX_NOTE
    assert [(r.code, r.exercise) for r in w.report] == [("note_truncated", w.blocks[0].title)]


def test_an_end_before_the_start_is_dropped():
    data = {
        "workouts": [
            dict(workout("t", [{"type": "normal", "reps": 5}]), end_time="2026-02-02T09:00:00Z")
        ]
    }
    assert plan(data).workouts[0].finished_at is None


# --- sets --------------------------------------------------------------------------------------


def test_set_types_map_to_warmup_and_working():
    squat = plan().workouts[0].blocks[0]
    assert rows(squat) == [
        (0, "warmup", 0, 40, 5),
        (1, "working", 0, 80, 5),
        (2, "working", 0, 80, 5),
        (3, "working", 0, 70, 8),
    ]
    assert [s.rpe for s in squat.sets] == [None, 7, 8.5, None]


def test_a_dropset_run_and_the_set_before_it_are_one_drop_set():
    pull = plan().workouts[0].blocks[1]
    assert rows(pull) == [(0, "drop", 0, 10, 5), (0, "drop", 1, 5, 4), (0, "drop", 2, 0, 3)]


def test_two_drop_sets_in_a_row_and_a_leading_dropset():
    block = one_block(
        [
            {"type": "dropset", "weight_kg": 9, "reps": 1},
            {"type": "normal", "weight_kg": 20, "reps": 5},
            {"type": "dropset", "weight_kg": 10, "reps": 5},
            {"type": "normal", "weight_kg": 20, "reps": 5},
            {"type": "dropset", "weight_kg": 10, "reps": 5},
        ]
    )
    assert rows(block) == [
        (0, "drop", 0, 9, 1),
        (1, "drop", 0, 20, 5),
        (1, "drop", 1, 10, 5),
        (2, "drop", 0, 20, 5),
        (2, "drop", 1, 10, 5),
    ]


def test_a_drop_set_past_the_last_step_is_reported():
    sets = [{"type": "normal", "weight_kg": 40, "reps": 1}]
    sets += [{"type": "dropset", "weight_kg": 40, "reps": 1}] * 20
    [w] = plan({"workouts": [workout("t", sets)]}).workouts
    assert len(w.blocks[0].sets) == 20
    assert w.blocks[0].sets[-1].drop_step == 19
    assert [(r.code, r.count) for r in w.report] == [("drop_too_long", 1)]


def test_sets_follow_their_index_not_the_file_order():
    block = one_block(
        [{"index": 1, "type": "normal", "reps": 2}, {"index": 0, "type": "warmup", "reps": 1}]
    )
    assert [(s.set_type, s.reps) for s in block.sets] == [("warmup", 1), ("working", 2)]


def test_timed_sets_are_imported_as_timed_and_a_bad_rpe_is_dropped():
    mixed = plan().workouts[1]
    plank = mixed.blocks[0]
    assert [(s.duration_s, s.reps, s.rpe) for s in plank.sets] == [
        (60, None, None),
        (45, None, None),
    ]
    assert ("rpe_dropped", "Test Plank Hold", 1) in [
        (r.code, r.exercise, r.count) for r in mixed.report
    ]


def test_cardio_unknown_and_empty_sets():
    mixed = plan().workouts[1]
    assert [b.title for b in mixed.blocks] == ["Test Plank Hold", "Band Test Pull"]
    band = mixed.blocks[1]
    assert rows(band) == [(0, "working", 0, 15, 6), (1, "working", 0, 15, 5)]
    assert [(r.code, r.exercise, r.count) for r in mixed.report] == [
        ("rpe_dropped", "Test Plank Hold", 1),
        ("cardio_set", "Test Run", 1),
        ("unknown_set_type", "Band Test Pull", 1),
        ("empty_set", "Band Test Pull", 1),
    ]


@pytest.mark.parametrize(
    "bad",
    [
        {"type": "normal", "weight_kg": -5, "reps": 5},
        {"type": "normal", "weight_kg": 1001, "reps": 5},
        {"type": "normal", "reps": 1000},
        {"type": "normal", "duration_seconds": 90_000},
    ],
)
def test_out_of_range_sets_are_skipped(bad):
    [w] = plan({"workouts": [workout("t", [bad, {"type": "normal", "reps": 3}])]}).workouts
    assert rows(w.blocks[0]) == [(0, "working", 0, None, 3)]
    assert [r.code for r in w.report] == ["out_of_range"]


# --- supersets and skipped workouts ------------------------------------------------------------


def test_a_shared_superset_id_is_one_superset():
    blocks = plan().workouts[0].blocks
    assert [(b.title, b.group) for b in blocks] == [
        ("Test Squat", None),
        ("Weighted Test Pull", 0),
        ("Test Row", 0),
    ]


def test_a_superset_of_one_exercise_is_a_lone_block():
    data = raw()
    data["workouts"][0]["exercises"][2]["superset_id"] = 7
    assert [b.group for b in plan(data).workouts[0].blocks] == [None, None, None]


def test_exercises_follow_their_index():
    data = raw()
    first = data["workouts"][0]["exercises"]
    first[0]["index"], first[2]["index"] = 2, 0
    assert [b.title for b in plan(data).workouts[0].blocks] == [
        "Test Row",
        "Weighted Test Pull",
        "Test Squat",
    ]


def test_a_workout_with_nothing_to_import_is_reported_not_planned():
    p = plan()
    assert [w.title for w in p.workouts] == ["Lower test day", "Mixed test day"]
    assert [(r.code, r.workout, r.date) for r in p.report] == [
        ("routines", None, None),
        ("cardio_set", "Cardio only", date(2026, 4, 1)),
        ("empty_workout", "Cardio only", date(2026, 4, 1)),
    ]
    assert p.report[0].count == 1


def test_a_workout_twice_in_the_file_is_planned_once():
    data = raw()
    data["workouts"].append(copy.deepcopy(data["workouts"][0]))
    p = plan(data)
    assert len(p.workouts) == 2
    assert "duplicate_workout" in [r.code for r in p.report]


# --- what the review screen needs -------------------------------------------------------------


def test_exercise_infos_carry_hevy_type_and_suggested_load_kind():
    infos = {i.title: i for i in plan().exercises}
    assert list(infos) == [
        "Test Squat",
        "Weighted Test Pull",
        "Test Row",
        "Test Plank Hold",
        "Band Test Pull",
    ]
    assert (
        infos["Weighted Test Pull"].hevy_type,
        infos["Weighted Test Pull"].suggested_load_kind,
    ) == (
        "bodyweight_weighted",
        "weighted_bodyweight",
    )
    assert infos["Band Test Pull"].suggested_load_kind == "assisted"
    assert infos["Test Squat"].suggested_load_kind == "external"
    assert infos["Test Plank Hold"].suggested_load_kind == "timed"
    assert (infos["Test Squat"].sets, infos["Test Squat"].workouts) == (4, 1)


def test_without_templates_a_timed_only_exercise_still_suggests_timed():
    data = raw()
    del data["exercise_templates"]
    infos = {i.title: i for i in plan(data).exercises}
    assert infos["Test Plank Hold"].suggested_load_kind == "timed"
    assert infos["Test Squat"].suggested_load_kind is None
    assert infos["Test Squat"].hevy_type is None


@pytest.mark.parametrize(
    ("hevy_type", "kind"),
    [
        ("weight_reps", "external"),
        ("reps_only", "bodyweight"),
        ("bodyweight_reps", "bodyweight"),
        ("bodyweight_weighted", "weighted_bodyweight"),
        ("bodyweight_assisted", "assisted"),
        ("bodyweight_assisted_reps", "assisted"),
        ("duration", "timed"),
        ("weight_duration", "timed"),
        ("something_new", None),
    ],
)
def test_hevy_types_suggest_a_load_kind(hevy_type, kind):
    assert mapping.suggested_load_kind(hevy_type) == kind


@pytest.mark.parametrize("data", [[], {"workouts": []}, {"workouts": [], "routines": [{}]}])
def test_an_export_without_workouts_is_refused(data):
    with pytest.raises(schema.ExportRefused) as refused:
        schema.parse_export(data)
    assert refused.value.code == "no_workouts"
