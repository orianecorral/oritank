"""The committed media seed: every item still passes the rules, and every key is in the catalog."""

import hashlib
import json
from importlib import resources

from oritank.catalog.build import exercise_id
from oritank.catalog.media import validate_item

SEED = resources.files("oritank.catalog.seed")


def load(name: str) -> dict:
    return json.loads(SEED.joinpath(name).read_text("utf-8"))


def test_every_committed_media_item_passes_the_rules():
    seed = load("media.json")
    problems = {
        key: validate_item(item)
        for key, items in seed["media"].items()
        for item in items
        if validate_item(item)
    }
    assert problems == {}
    assert all(seed["media"].values())


def test_the_media_version_is_the_digest_of_its_content():
    seed = load("media.json")
    digest = hashlib.sha256(json.dumps(seed["media"], sort_keys=True).encode()).hexdigest()
    assert seed["version"] == digest[:16]


def test_media_follows_the_hand_checked_mapping():
    mapping = load("media_map.json")
    seed = load("media.json")
    assert list(seed["media"]) == list(mapping)
    for key, entry in mapping.items():
        assert entry["checked"].strip(), key
        assert len(seed["media"][key]) == len(entry["items"]), key


def test_every_mapped_key_is_in_the_catalog():
    ids = {e["id"] for e in load("catalog.json")["exercises"]}
    assert [k for k in load("media_map.json") if exercise_id(k) not in ids] == []


def test_every_competition_lift_has_media():
    lifts = {e["id"] for e in load("catalog.json")["exercises"] if e["is_competition_lift"]}
    mapped = {exercise_id(k) for k in load("media.json")["media"]}
    assert lifts <= mapped
