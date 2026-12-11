"""The personal layer: overrides, custom Exercises, Variations and Merge into… (issue #27)."""

import uuid

import pytest
from sqlalchemy import select

from oritank import accounts
from oritank.catalog import personal
from oritank.catalog.matcher import match
from oritank.catalog.models import Exercise, ExerciseAlias, ExerciseMerge, ExerciseOverride
from oritank.catalog.seeding import seed_catalog
from oritank.db import utcnow
from oritank.ownership import NotFound, scoped
from oritank.training_math import LoggedSet, personal_records
from oritank.workouts.models import Workout, WorkoutBlock, WorkoutSet
from tests.test_catalog_db import BENCH, PAUSE, SQUAT, make_seed

SQUAT_ID = uuid.UUID(SQUAT["id"])
PAUSE_ID = uuid.UUID(PAUSE["id"])
BENCH_ID = uuid.UUID(BENCH["id"])


@pytest.fixture
def two(db):
    seed_catalog(db, make_seed(BENCH, SQUAT, PAUSE))
    a = accounts.create_account(db, "a@example.com", "correct horse battery").athlete
    b = accounts.create_account(db, "b@example.com", "correct horse battery").athlete
    db.flush()
    return a, b


def by_id(db, athlete):
    return {e.id: e for e in personal.effective_catalog(db, athlete)}


def test_without_personal_rows_the_catalog_is_the_shared_one(db, two):
    a, _ = two
    cat = by_id(db, a)
    squat = cat[SQUAT_ID]
    assert (squat.name, squat.load_kind, squat.load_step, squat.tags) == (
        "Squat",
        "external",
        2.5,
        ["Lower"],
    )
    assert squat.overridden == [] and squat.inherits == [] and not squat.custom
    assert cat[PAUSE_ID].parent_id == SQUAT_ID
    assert cat[BENCH_ID].as_json()["aliases"] == ["développé couché"]


def test_an_override_changes_only_that_athlete(db, two):
    a, b = two
    personal.update_exercise(
        db, a, SQUAT_ID, {"name": "Squat barre", "load_step": 1.25, "tags": ["Legs", "Lower"]}
    )
    mine = by_id(db, a)[SQUAT_ID]
    assert (mine.name, mine.load_step, mine.tags) == ("Squat barre", 1.25, ["Legs", "Lower"])
    assert sorted(mine.overridden) == ["load_step", "name", "tags"]
    # the shared name stays findable after a rename
    assert "Squat" in mine.as_entry().aliases
    assert "Squat barre" in mine.athlete_aliases
    # the shared row and the other Athlete are untouched
    shared = db.get(Exercise, SQUAT_ID)
    assert (shared.name, shared.load_step) == ("Squat", 2.5)
    theirs = by_id(db, b)[SQUAT_ID]
    assert (theirs.name, theirs.load_step, theirs.overridden) == ("Squat", 2.5, [])
    assert "Squat barre" not in theirs.athlete_aliases


def test_null_resets_an_override_field(db, two):
    a, _ = two
    personal.update_exercise(db, a, SQUAT_ID, {"name": "Squat barre", "load_step": 1.25})
    personal.update_exercise(db, a, SQUAT_ID, {"load_step": None})
    mine = by_id(db, a)[SQUAT_ID]
    assert (mine.name, mine.load_step, mine.overridden) == ("Squat barre", 2.5, ["name"])
    assert len(db.scalars(select(ExerciseOverride)).all()) == 1


def test_a_tombstoned_override_is_revived(db, two):
    a, _ = two
    personal.update_exercise(db, a, SQUAT_ID, {"load_step": 5})
    row = db.scalars(select(ExerciseOverride)).one()
    row.deleted_at = row.updated_at
    db.flush()
    assert by_id(db, a)[SQUAT_ID].load_step == 2.5
    personal.update_exercise(db, a, SQUAT_ID, {"unilateral": True})
    mine = by_id(db, a)[SQUAT_ID]
    assert (mine.load_step, mine.unilateral) == (5.0, True)


def test_a_custom_exercise_needs_only_a_name(db, two):
    a, b = two
    new_id = personal.create_exercise(db, a, {"name": "  Tractions   australiennes "})
    mine = by_id(db, a)[new_id]
    assert mine.custom and mine.name == "Tractions australiennes"
    assert (mine.load_kind, mine.load_step, mine.tags, mine.unilateral) == (
        "external",
        2.5,
        [],
        False,
    )
    assert mine.athlete_aliases == ["Tractions australiennes"]
    assert mine.as_json()["aliases"] == []  # the name itself is not listed again
    assert new_id not in by_id(db, b)
    row = db.get(Exercise, new_id)
    assert (row.source, row.athlete_id) == ("custom", a.id)


def test_a_custom_exercise_takes_its_optional_fields(db, two):
    a, _ = two
    new_id = personal.create_exercise(
        db,
        a,
        {
            "name": "Pistol squat",
            "tags": ["Lower", "Lower", " Legs "],
            "load_kind": "weighted_bodyweight",
            "load_step": 1,
            "unilateral": True,
        },
    )
    mine = by_id(db, a)[new_id]
    assert (mine.load_kind, mine.load_step, mine.tags, mine.unilateral) == (
        "weighted_bodyweight",
        1.0,
        ["Legs", "Lower"],
        True,
    )


@pytest.mark.parametrize(
    "data",
    [
        {},
        {"name": "   "},
        {"name": 3},
        {"name": "x" * 201},
        {"name": "ok", "load_kind": "magic"},
        {"name": "ok", "load_step": -1},
        {"name": "ok", "load_step": 101},
        {"name": "ok", "load_step": "2"},
        {"name": "ok", "load_step": True},
        {"name": "ok", "unilateral": "yes"},
        {"name": "ok", "tags": "Upper"},
        {"name": "ok", "tags": [1]},
        {"name": "ok", "tags": ["x" * 41]},
        {"name": "ok", "tags": [f"t{i}" for i in range(21)]},
        {"name": "!!!"},
    ],
)
def test_invalid_custom_exercises_are_refused(db, two, data):
    a, _ = two
    with pytest.raises(personal.Invalid):
        personal.create_exercise(db, a, data)


def test_a_variation_follows_its_parent_until_changed(db, two):
    a, _ = two
    var_id = personal.create_exercise(db, a, {"name": "Squat tempo", "parent_id": str(SQUAT_ID)})
    var = by_id(db, a)[var_id]
    assert var.parent_id == SQUAT_ID
    assert var.inherits == ["load_kind", "load_step", "tags", "media"]
    assert (var.load_step, var.tags) == (2.5, ["Lower"])

    # the parent's override flows through live
    personal.update_exercise(db, a, SQUAT_ID, {"load_step": 1.25, "tags": ["Legs"]})
    var = by_id(db, a)[var_id]
    assert (var.load_step, var.tags) == (1.25, ["Legs"])

    # editing one field on the Variation detaches only that field
    personal.update_exercise(db, a, var_id, {"load_step": 5})
    personal.update_exercise(db, a, SQUAT_ID, {"load_step": 2, "tags": ["Lower"]})
    var = by_id(db, a)[var_id]
    assert (var.load_step, var.tags) == (5.0, ["Lower"])
    assert var.inherits == ["load_kind", "tags", "media"]

    # null re-attaches it
    personal.update_exercise(db, a, var_id, {"load_step": None})
    var = by_id(db, a)[var_id]
    assert var.load_step == 2.0
    assert var.inherits == ["load_kind", "load_step", "tags", "media"]


def test_a_variation_given_a_field_does_not_inherit_it(db, two):
    a, _ = two
    var_id = personal.create_exercise(
        db, a, {"name": "Squat sangles", "parent_id": str(SQUAT_ID), "tags": ["Straps"]}
    )
    var = by_id(db, a)[var_id]
    assert var.tags == ["Straps"] and "tags" not in var.inherits


def test_a_variation_of_a_variation_inherits_through_both(db, two):
    a, _ = two
    mid = personal.create_exercise(db, a, {"name": "Squat tempo", "parent_id": str(SQUAT_ID)})
    leaf = personal.create_exercise(db, a, {"name": "Squat tempo 3", "parent_id": str(mid)})
    personal.update_exercise(db, a, SQUAT_ID, {"load_kind": "timed"})
    assert by_id(db, a)[leaf].load_kind == "timed"


def test_a_variation_needs_a_visible_parent(db, two):
    a, b = two
    theirs = personal.create_exercise(db, b, {"name": "Leur exercice"})
    with pytest.raises(NotFound):
        personal.create_exercise(db, a, {"name": "x", "parent_id": str(theirs)})
    with pytest.raises(NotFound):
        personal.create_exercise(db, a, {"name": "x", "parent_id": "not-a-uuid"})


def test_editing_an_own_exercise_edits_it_in_place(db, two):
    a, _ = two
    own = personal.create_exercise(db, a, {"name": "Rowing", "tags": ["Back"]})
    personal.update_exercise(db, a, own, {"name": "Rowing barre", "tags": None, "unilateral": True})
    row = by_id(db, a)[own]
    assert (row.name, row.tags, row.unilateral) == ("Rowing barre", [], True)
    assert sorted(row.athlete_aliases) == ["Rowing", "Rowing barre"]
    personal.update_exercise(db, a, own, {"unilateral": None})
    assert by_id(db, a)[own].unilateral is False
    assert db.scalars(select(ExerciseOverride)).all() == []


@pytest.mark.parametrize(
    "changes",
    [{"name": None}, {"load_kind": None}, {"load_step": None}, {"parent_id": "x"}],
)
def test_required_fields_of_an_own_exercise_cannot_be_cleared(db, two, changes):
    a, _ = two
    own = personal.create_exercise(db, a, {"name": "Rowing"})
    with pytest.raises(personal.Invalid):
        personal.update_exercise(db, a, own, changes)


def test_another_athletes_exercise_cannot_be_edited(db, two):
    a, b = two
    theirs = personal.create_exercise(db, b, {"name": "Leur exercice"})
    with pytest.raises(NotFound):
        personal.effective_exercise(db, a, theirs)
    with pytest.raises(NotFound):
        personal.update_exercise(db, a, theirs, {"name": "Mine"})
    assert db.get(Exercise, theirs).name == "Leur exercice"


# --- Merge into… --------------------------------------------------------------------------


def test_a_merge_hides_the_exercise_and_redirects_it(db, two):
    a, b = two
    personal.merge(db, a, PAUSE_ID, SQUAT_ID)
    assert PAUSE_ID not in by_id(db, a)
    assert PAUSE_ID in by_id(db, b)  # private
    assert personal.resolve(db, a, PAUSE_ID) == SQUAT_ID
    assert personal.resolve(db, b, PAUSE_ID) == PAUSE_ID
    assert personal.history_ids(db, a, SQUAT_ID) == {SQUAT_ID, PAUSE_ID}
    assert personal.history_ids(db, a, PAUSE_ID) == {SQUAT_ID, PAUSE_ID}
    assert personal.history_ids(db, b, SQUAT_ID) == {SQUAT_ID}
    # its names now find the kept Exercise, for this Athlete only
    [result] = match(["pause squat"], personal.match_entries(db, a))
    assert result.exact.exercise_id == str(SQUAT_ID)
    [result] = match(["pause squat"], personal.match_entries(db, b))
    assert result.exact.exercise_id == str(PAUSE_ID)


def test_merges_stay_flat(db, two):
    a, _ = two
    own = personal.create_exercise(db, a, {"name": "Squat maison"})
    personal.merge(db, a, PAUSE_ID, own)
    personal.merge(db, a, own, SQUAT_ID)
    rows = db.scalars(select(ExerciseMerge).where(ExerciseMerge.athlete_id == a.id)).all()
    assert {(r.from_exercise_id, r.into_exercise_id) for r in rows} == {
        (PAUSE_ID, SQUAT_ID),
        (own, SQUAT_ID),
    }
    assert personal.history_ids(db, a, SQUAT_ID) == {SQUAT_ID, PAUSE_ID, own}
    squat = next(e for e in personal.effective_catalog(db, a) if e.id == SQUAT_ID)
    assert squat.as_json()["merged_ids"] == sorted([str(PAUSE_ID), str(own)])
    aliases = db.scalars(
        select(ExerciseAlias.alias).where(
            ExerciseAlias.athlete_id == a.id, ExerciseAlias.exercise_id == SQUAT_ID
        )
    ).all()
    assert sorted(aliases) == ["Pause squat", "Squat maison"]


def test_a_merged_away_exercise_cannot_be_merged_or_edited(db, two):
    a, _ = two
    personal.merge(db, a, PAUSE_ID, SQUAT_ID)
    with pytest.raises(NotFound):
        personal.merge(db, a, PAUSE_ID, BENCH_ID)
    with pytest.raises(NotFound):
        personal.merge(db, a, BENCH_ID, PAUSE_ID)
    with pytest.raises(NotFound):
        personal.update_exercise(db, a, PAUSE_ID, {"name": "x"})
    with pytest.raises(personal.Invalid):
        personal.merge(db, a, SQUAT_ID, SQUAT_ID)


def test_an_undone_merge_can_be_merged_again(db, two):
    a, _ = two
    personal.merge(db, a, PAUSE_ID, SQUAT_ID)
    row = db.scalars(select(ExerciseMerge)).one()
    row.deleted_at = row.updated_at
    db.flush()
    assert PAUSE_ID in by_id(db, a)
    personal.merge(db, a, PAUSE_ID, BENCH_ID)
    assert personal.resolve(db, a, PAUSE_ID) == BENCH_ID
    assert len(db.scalars(select(ExerciseMerge)).all()) == 1


def test_merging_into_another_athletes_exercise_is_not_found(db, two):
    a, b = two
    theirs = personal.create_exercise(db, b, {"name": "Leur exercice"})
    with pytest.raises(NotFound):
        personal.merge(db, a, SQUAT_ID, theirs)
    with pytest.raises(NotFound):
        personal.merge(db, a, theirs, SQUAT_ID)
    assert personal.resolve(db, a, SQUAT_ID) == SQUAT_ID


def test_variations_of_a_merged_exercise_follow_the_kept_one(db, two):
    a, _ = two
    own = personal.create_exercise(db, a, {"name": "Squat maison"})
    var = personal.create_exercise(db, a, {"name": "Squat maison tempo", "parent_id": str(own)})
    personal.update_exercise(db, a, SQUAT_ID, {"load_step": 1.25})
    personal.merge(db, a, own, SQUAT_ID)
    eff = by_id(db, a)[var]
    assert (eff.parent_id, eff.load_step) == (SQUAT_ID, 1.25)
    assert db.get(Exercise, var).parent_id == own  # not re-parented on disk (P2)
    # merging the parent into its own Variation drops the self-reference
    personal.merge(db, a, SQUAT_ID, var)
    assert by_id(db, a)[var].parent_id is None


def test_confirm_alias_resolves_through_merges(db, two):
    a, _ = two
    personal.merge(db, a, PAUSE_ID, SQUAT_ID)
    assert personal.confirm_alias(db, a, PAUSE_ID, "Squat pause 2s") == SQUAT_ID
    [result] = match(["squat pause 2s"], personal.match_entries(db, a))
    assert result.exact.exercise_id == str(SQUAT_ID)
    # confirming the same spelling elsewhere re-points it
    personal.confirm_alias(db, a, BENCH_ID, "squat pause 2s")
    [result] = match(["Squat pause 2s"], personal.match_entries(db, a))
    assert result.exact.exercise_id == str(BENCH_ID)


# --- acceptance: a merge moves sets and PRs ------------------------------------------------
# Sets are #29's `workout_sets`. The PR query selects them through `history_ids`, so sets
# logged (or queued offline) under a merged-away id count for the kept Exercise.


def log(db, athlete, exercise_id, load, reps):
    now = utcnow()
    w = Workout(athlete_id=athlete.id, started_at=now)
    db.add(w)
    db.flush()
    b = WorkoutBlock(athlete_id=athlete.id, workout_id=w.id, position=0, exercise_id=exercise_id)
    db.add(b)
    db.flush()
    db.add(
        WorkoutSet(
            athlete_id=athlete.id,
            block_id=b.id,
            exercise_id=exercise_id,
            position=0,
            load_kg=load,
            reps=reps,
            done_at=now,
        )
    )
    db.flush()


def prs(db, athlete, exercise_id):
    ids = personal.history_ids(db, athlete, exercise_id)
    rows = db.scalars(
        scoped(select(WorkoutSet), WorkoutSet, athlete)
        .where(WorkoutSet.exercise_id.in_(ids))
        .order_by(WorkoutSet.id)
    ).all()
    kept = str(personal.resolve(db, athlete, exercise_id))
    sets = [LoggedSet(str(r.id), kept, "working", r.load_kg, reps=r.reps) for r in rows]
    return personal_records(kept, "external", sets)


def test_a_merge_moves_sets_and_prs(db, two):
    a, b = two
    own = personal.create_exercise(db, a, {"name": "Squat barre basse"})
    log(db, a, SQUAT_ID, 100, 3)
    log(db, a, own, 120, 3)  # the best triple, logged under the duplicate
    log(db, a, own, 90, 5)
    log(db, b, SQUAT_ID, 60, 3)
    assert {m.reps: m.load_kg for m in prs(db, a, SQUAT_ID).rep_maxes} == {3: 100}

    personal.merge(db, a, own, SQUAT_ID)
    after = prs(db, a, SQUAT_ID)
    assert {m.reps: m.load_kg for m in after.rep_maxes} == {3: 120, 5: 90}
    assert after.best_e1rm.total_kg == pytest.approx(120 * (1 + 3 / 30))
    # a set queued offline under the old id still counts
    log(db, a, own, 125, 3)
    assert {m.reps: m.load_kg for m in prs(db, a, SQUAT_ID).rep_maxes}[3] == 125
    # the other Athlete is untouched
    assert {m.reps: m.load_kg for m in prs(db, b, SQUAT_ID).rep_maxes} == {3: 60}
