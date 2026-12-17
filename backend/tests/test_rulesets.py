"""The shared Rulesets file: its federations and the Exercises its Competition Lifts name."""

import json
from pathlib import Path

from oritank.catalog import build
from oritank.rulesets import RULESETS

ROOT = Path(__file__).resolve().parents[2]
FILE = json.loads((ROOT / "shared" / "rulesets" / "rulesets.json").read_text(encoding="utf-8"))
ENTRIES = json.loads(
    (ROOT / "backend" / "src" / "oritank" / "catalog" / "seed" / "oritank_entries.json").read_text(
        encoding="utf-8"
    )
)


def test_the_server_knows_exactly_the_files_federations():
    assert tuple(r["id"] for r in FILE["rulesets"]) == RULESETS


def test_every_lift_names_seeded_competition_lifts():
    competition = {f"oritank:{e['slug']}" for e in ENTRIES if e.get("competition_lift")}
    for ruleset in FILE["rulesets"]:
        keys = [lift["key"] for lift in ruleset["lifts"]]
        assert len(keys) == len(set(keys)), ruleset["id"]
        for lift in ruleset["lifts"]:
            assert lift["exercises"], (ruleset["id"], lift["key"])
            keys = {e["key"] for e in lift["exercises"]}
            assert keys <= competition, (ruleset["id"], lift["key"])
            # The phone reads the id; it must be the seed's deterministic id for that key.
            for exercise in lift["exercises"]:
                assert exercise["id"] == build.exercise_id(exercise["key"])


def test_criteria_are_fr_and_en_text_items():
    # Issue #38 fills these in oritank's own words; until then a list may be empty.
    for ruleset in FILE["rulesets"]:
        for lift in ruleset["lifts"]:
            for item in lift["criteria"]:
                assert set(item) == {"fr", "en"}
                assert all(isinstance(v, str) and v.strip() for v in item.values())
