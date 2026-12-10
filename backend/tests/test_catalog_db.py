import copy
import uuid

import pytest
from sqlalchemy import func, select

from oritank import accounts
from oritank.catalog.models import CatalogMeta, Exercise, ExerciseAlias, ExerciseTag
from oritank.catalog.queries import visible_exercises
from oritank.catalog.seeding import load_packaged_seed, seed_catalog


def make_seed(*exercises, version="v1"):
    return {
        "version": version,
        "attribution": {"dataset": "exercises-dataset", "licence": "MIT"},
        "exercises": list(exercises),
    }


def entry(key, name, **extra):
    base = {
        "id": str(uuid.uuid5(uuid.NAMESPACE_URL, key)),
        "source": "exds",
        "source_ref": key,
        "name": name,
        "parent_id": None,
        "load_kind": "external",
        "load_step": 2.5,
        "body_part": "chest",
        "equipment": "barbell",
        "muscles": {"target": "pectorals", "group": "chest", "secondary": []},
        "steps": {"en": ["Press."], "fr": ["Pousse."]},
        "tags": ["Upper"],
        "aliases": [],
        "is_competition_lift": False,
        "folded_refs": [],
        "absorbed_refs": [],
    }
    base.update(extra)
    return base


BENCH = entry("bench", "barbell bench press", aliases=["développé couché"])
SQUAT = entry("squat", "Squat", source="oritank", tags=["Lower"], is_competition_lift=True)
PAUSE = entry("pause", "Pause squat", source="oritank", parent_id=SQUAT["id"], tags=["Lower"])


def test_seeding_creates_exercises_tags_aliases_and_version(db):
    seed_catalog(db, make_seed(BENCH, SQUAT, PAUSE))
    bench = db.get(Exercise, uuid.UUID(BENCH["id"]))
    assert bench.name == "barbell bench press" and bench.athlete_id is None
    assert bench.steps == {"en": ["Press."], "fr": ["Pousse."]}
    assert [t.tag for t in bench.tags] == ["Upper"]
    alias = db.scalars(select(ExerciseAlias).where(ExerciseAlias.exercise_id == bench.id)).one()
    assert (alias.alias, alias.normalised) == ("développé couché", "developpe couche")
    assert db.get(Exercise, uuid.UUID(PAUSE["id"])).parent_id == uuid.UUID(SQUAT["id"])
    assert db.get(CatalogMeta, "version").value == "v1"


def test_seeding_twice_changes_nothing(db):
    seed_catalog(db, make_seed(BENCH, SQUAT, PAUSE))
    first = db.get(Exercise, uuid.UUID(BENCH["id"])).updated_at
    assert seed_catalog(db, make_seed(BENCH, SQUAT, PAUSE)) == {
        "inserted": 0,
        "updated": 0,
        "hidden": 0,
        "unchanged": 3,
    }
    assert db.get(Exercise, uuid.UUID(BENCH["id"])).updated_at == first
    assert len(db.scalars(select(ExerciseTag)).all()) == 3


def test_a_changed_entry_is_updated(db):
    seed_catalog(db, make_seed(BENCH))
    renamed = dict(BENCH, name="bench press", tags=["Upper", "Chest"], aliases=["bench"])
    assert seed_catalog(db, make_seed(renamed, version="v2"))["updated"] == 1
    bench = db.get(Exercise, uuid.UUID(BENCH["id"]))
    db.refresh(bench)
    assert bench.name == "bench press"
    assert sorted(t.tag for t in bench.tags) == ["Chest", "Upper"]
    aliases = db.scalars(select(ExerciseAlias.alias).where(ExerciseAlias.exercise_id == bench.id))
    assert aliases.all() == ["bench"]
    assert db.get(CatalogMeta, "version").value == "v2"


def test_a_removed_entry_is_hidden_not_deleted(db):
    seed_catalog(db, make_seed(BENCH, SQUAT))
    assert seed_catalog(db, make_seed(SQUAT, version="v2"))["hidden"] == 1
    bench = db.get(Exercise, uuid.UUID(BENCH["id"]))
    assert bench is not None and bench.hidden
    # ...and comes back if the seed brings it back.
    seed_catalog(db, make_seed(BENCH, SQUAT, version="v3"))
    db.refresh(bench)
    assert not bench.hidden


def test_seeding_never_touches_an_athletes_own_exercises(db):
    athlete = accounts.create_account(db, "me@example.com", "correct horse battery").athlete
    mine = Exercise(
        athlete_id=athlete.id,
        source="custom",
        name="My odd row",
        load_kind="external",
        load_step=2.5,
    )
    db.add(mine)
    db.flush()
    seed_catalog(db, make_seed(BENCH))
    db.refresh(mine)
    assert not mine.hidden


def test_visible_exercises_are_shared_plus_own_minus_hidden(db):
    me = accounts.create_account(db, "me@example.com", "correct horse battery").athlete
    other = accounts.create_account(db, "other@example.com", "correct horse battery").athlete
    seed_catalog(db, make_seed(BENCH, SQUAT))
    seed_catalog(db, make_seed(SQUAT, version="v2"))  # hides BENCH
    db.add_all(
        [
            Exercise(
                athlete_id=me.id, source="custom", name="mine", load_kind="external", load_step=1
            ),
            Exercise(
                athlete_id=other.id,
                source="custom",
                name="theirs",
                load_kind="external",
                load_step=1,
            ),
        ]
    )
    db.flush()
    names = {e.name for e in db.scalars(visible_exercises(me))}
    assert names == {"Squat", "mine"}


def test_the_packaged_seed_loads(db):
    seed = load_packaged_seed()
    assert len(seed["exercises"]) > 1000
    counts = seed_catalog(db, seed)
    assert counts["inserted"] == len(seed["exercises"])
    lifts = db.scalars(select(Exercise.name).where(Exercise.is_competition_lift)).all()
    assert set(lifts) == {
        "Muscle-up",
        "Weighted pull-up",
        "Weighted chin-up",
        "Weighted dip",
        "Squat",
    }


def test_seed_with_an_unknown_parent_is_rejected(db):
    orphan = dict(PAUSE, parent_id=str(uuid.uuid4()))
    with pytest.raises(ValueError, match="parent"):
        seed_catalog(db, make_seed(copy.deepcopy(orphan)))


def test_the_cli_seeds_the_packaged_catalog(db, capsys):
    from oritank import cli

    assert cli.main(["seed-catalog"], session_factory=lambda: db) == 0
    out = capsys.readouterr().out
    assert "inserted" in out and load_packaged_seed()["version"] in out
    assert db.scalar(select(func.count()).select_from(Exercise)) > 1000


def test_reseeding_moves_a_variation_to_a_new_parent(db):
    seed_catalog(db, make_seed(BENCH, SQUAT, PAUSE))
    moved = dict(PAUSE, parent_id=BENCH["id"])
    counts = seed_catalog(db, make_seed(BENCH, SQUAT, moved, version="v2"))
    assert counts["updated"] == 1
    assert db.get(Exercise, uuid.UUID(PAUSE["id"])).parent_id == uuid.UUID(BENCH["id"])
