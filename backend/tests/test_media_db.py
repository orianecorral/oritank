"""Seeding the Exercise Schema media and the Common mistakes."""

import copy
import uuid

import pytest
from sqlalchemy import func, select

from oritank.catalog.build import exercise_id
from oritank.catalog.models import CatalogMeta, Exercise, ExerciseMedia
from oritank.catalog.seeding import load_packaged_media, seed_catalog, seed_media
from tests.test_catalog_db import entry, make_seed

SQUAT = entry(
    "squat",
    "Squat",
    id=exercise_id("oritank:squat"),
    source="oritank",
    is_competition_lift=True,
    mistakes={"en": ["Cutting depth."], "fr": ["Descendre trop haut."]},
)
DIP = entry("dip", "chest dip", id=exercise_id("exds:0251"))

IMAGE = {
    "kind": "image",
    "provider": "wger",
    "url": "https://wger.de/media/exercise-images/1/a.png",
    "thumb_url": "https://wger.de/media/exercise-images/1/a.png.400x400_q85.png",
    "licence": "CC-BY-SA-4.0",
    "licence_url": "https://creativecommons.org/licenses/by-sa/4.0/",
    "author": "Ann Artist",
    "source_url": "https://wger.de/en/exercise/1/view-base",
}
VIDEO = {
    **IMAGE,
    "kind": "video",
    "url": "https://wger.de/media/exercise-video/1/v.mp4",
    "thumb_url": None,
    "author": "Vic Video",
}
GIF = {
    **IMAGE,
    "provider": "commons",
    "url": "https://upload.wikimedia.org/wikipedia/commons/a/ab/Squat.gif",
    "thumb_url": "https://upload.wikimedia.org/wikipedia/commons/a/ab/Squat.gif",
    "licence": "PD",
    "licence_url": "https://commons.wikimedia.org/wiki/Help:Public_domain",
    "source_url": "https://commons.wikimedia.org/wiki/File:Squat.gif",
}


def media_seed(media, version="m1"):
    return {"version": version, "media": copy.deepcopy(media)}


def rows(db, ex_id):
    return db.scalars(
        select(ExerciseMedia)
        .where(ExerciseMedia.exercise_id == uuid.UUID(ex_id))
        .order_by(ExerciseMedia.position)
    ).all()


@pytest.fixture
def catalog(db):
    seed_catalog(db, make_seed(SQUAT, DIP))
    return db


def test_mistakes_are_seeded_and_default_to_empty(catalog):
    assert catalog.get(Exercise, uuid.UUID(SQUAT["id"])).mistakes == SQUAT["mistakes"]
    assert catalog.get(Exercise, uuid.UUID(DIP["id"])).mistakes == {}


def test_changed_mistakes_update_the_exercise(catalog):
    changed = dict(SQUAT, mistakes={"en": ["Knees in."], "fr": ["Genoux rentrés."]})
    assert seed_catalog(catalog, make_seed(changed, DIP, version="v2"))["updated"] == 1
    assert catalog.get(Exercise, uuid.UUID(SQUAT["id"])).mistakes["en"] == ["Knees in."]


def test_media_is_seeded_in_order_with_its_version(catalog):
    counts = seed_media(catalog, media_seed({"oritank:squat": [GIF, VIDEO], "exds:0251": [IMAGE]}))
    assert counts == {"replaced": 2, "unchanged": 0, "cleared": 0}
    squat = rows(catalog, SQUAT["id"])
    assert [(m.position, m.kind, m.provider) for m in squat] == [
        (0, "image", "commons"),
        (1, "video", "wger"),
    ]
    assert squat[0].licence == "PD" and squat[1].author == "Vic Video"
    assert catalog.get(CatalogMeta, "media_version").value == "m1"


def test_seeding_media_twice_changes_nothing(catalog):
    seed = media_seed({"oritank:squat": [GIF, VIDEO]})
    seed_media(catalog, seed)
    assert seed_media(catalog, seed) == {"replaced": 0, "unchanged": 1, "cleared": 0}
    assert len(rows(catalog, SQUAT["id"])) == 2


def test_a_changed_item_replaces_the_exercises_media(catalog):
    seed_media(catalog, media_seed({"oritank:squat": [GIF, VIDEO]}))
    counts = seed_media(
        catalog, media_seed({"oritank:squat": [dict(VIDEO, author="Vi")]}, version="m2")
    )
    assert counts["replaced"] == 1
    assert [m.author for m in rows(catalog, SQUAT["id"])] == ["Vi"]
    assert catalog.get(CatalogMeta, "media_version").value == "m2"


def test_media_dropped_from_the_seed_is_cleared(catalog):
    seed_media(catalog, media_seed({"oritank:squat": [GIF], "exds:0251": [IMAGE]}))
    counts = seed_media(catalog, media_seed({"exds:0251": [IMAGE]}, version="m2"))
    assert counts == {"replaced": 0, "unchanged": 1, "cleared": 1}
    assert rows(catalog, SQUAT["id"]) == []


def test_an_unknown_exercise_key_fails_and_writes_nothing(catalog):
    with pytest.raises(ValueError, match="oritank:nope"):
        seed_media(catalog, media_seed({"oritank:squat": [GIF], "oritank:nope": [IMAGE]}))
    assert catalog.scalar(select(func.count()).select_from(ExerciseMedia)) == 0


@pytest.mark.parametrize(
    "change",
    [
        {"url": "http://wger.de/media/a.png"},
        {"url": "https://evil.example/a.png"},
        {"thumb_url": "javascript:alert(1)"},
        {"source_url": "https://evil.example/"},
        {"licence": "CC-BY-4.0"},
        {"licence_url": "https://evil.example/"},
        {"author": "free-exercise-db"},
        {"author": ""},
    ],
)
def test_a_bad_item_fails_at_seed_time(catalog, change):
    with pytest.raises(ValueError, match="oritank:squat"):
        seed_media(catalog, media_seed({"oritank:squat": [GIF, dict(IMAGE, **change)]}))
    assert catalog.scalar(select(func.count()).select_from(ExerciseMedia)) == 0


def test_the_packaged_media_seeds_on_the_packaged_catalog(db, capsys):
    from oritank import cli

    assert cli.main(["seed-catalog"], session_factory=lambda: db) == 0
    out = capsys.readouterr().out
    media = load_packaged_media()
    assert f"media {media['version']}:" in out
    total = sum(len(items) for items in media["media"].values())
    assert db.scalar(select(func.count()).select_from(ExerciseMedia)) == total
    squat = db.get(Exercise, uuid.UUID(exercise_id("oritank:squat")))
    assert squat.media and squat.mistakes["fr"]
