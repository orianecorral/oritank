import json
import uuid
from pathlib import Path

import pytest

from oritank.catalog import build
from oritank.catalog.seeding import load_packaged_seed
from oritank.catalog.text import normalise_name

FIXTURE = Path(__file__).parent / "fixtures" / "dataset_sample.json"
OWN = [
    {
        "slug": "weighted-pull-up",
        "name": "Weighted pull-up",
        "load_kind": "weighted_bodyweight",
        "load_step": 1.25,
        "tags": ["Upper", "Back", "Pull ups"],
        "competition_lift": True,
        "aliases": ["traction lestée", "tractions lestées"],
        "absorbs": ["weighted pull-up"],
        "body_part": "back",
        "equipment": "weighted",
        "muscles": {"target": "lats", "group": "lats", "secondary": ["biceps"]},
        "steps": {"en": ["Hang.", "Pull."], "fr": ["Suspends-toi.", "Tire."]},
        "mistakes": {"en": ["Kipping."], "fr": ["Le kip."]},
    },
    {
        "slug": "muscle-up",
        "name": "Muscle-up",
        "load_kind": "weighted_bodyweight",
        "load_step": 1.25,
        "tags": ["Upper", "MU"],
        "competition_lift": True,
        "aliases": ["mu"],
        "absorbs": ["muscle up"],
        "body_part": "back",
        "equipment": "weighted",
        "muscles": {"target": "lats", "group": "lats", "secondary": []},
        "steps": {"en": ["Up."], "fr": ["Monte."]},
    },
    {
        "slug": "pause-squat",
        "name": "Pause squat",
        "parent": "squat",
        "load_kind": "external",
        "load_step": 2.5,
        "tags": ["Lower"],
        "aliases": ["squat pause"],
        "body_part": "upper legs",
        "equipment": "barbell",
        "muscles": {"target": "quads", "group": "quads", "secondary": []},
        "steps": {"en": ["Pause."], "fr": ["Pause."]},
    },
    {
        "slug": "squat",
        "name": "Squat",
        "load_kind": "external",
        "load_step": 2.5,
        "tags": ["Lower"],
        "competition_lift": True,
        "aliases": ["back squat"],
        "absorbs": ["barbell full squat"],
        "body_part": "upper legs",
        "equipment": "barbell",
        "muscles": {"target": "quads", "group": "quads", "secondary": []},
        "steps": {"en": ["Squat."], "fr": ["Squatte."]},
    },
]
GENERIC = {"weighted-pull-up": ["pullup lest"], "exds:0006": ["chinup", "CU"]}


@pytest.fixture
def seed():
    raw = json.loads(FIXTURE.read_text(encoding="utf-8"))
    return build.build_seed(raw, OWN, GENERIC, source=build.Source("x/y", "abc123"))


def by_name(seed, name):
    return next(e for e in seed["exercises"] if e["name"] == name)


def names(seed):
    return {e["name"] for e in seed["exercises"]}


def test_normalise_name():
    assert normalise_name("  Tractions  Lestées! ") == "tractions lestees"
    assert normalise_name("Pull-Up (neutral grip)") == "pull up neutral grip"


def test_ids_are_deterministic(seed):
    assert by_name(seed, "chin-up")["id"] == str(uuid.uuid5(build.NAMESPACE, "exds:0006"))
    assert by_name(seed, "Squat")["id"] == str(uuid.uuid5(build.NAMESPACE, "oritank:squat"))


def test_media_fields_never_reach_the_seed(seed):
    text = json.dumps(seed)
    for leaked in ["images/", "videos/", "gif_url", "media_id", "(c) someone"]:
        assert leaked not in text


def test_only_english_and_french_steps_are_kept(seed):
    assert by_name(seed, "chin-up")["steps"] == {"en": ["Pull."], "fr": ["Tire."]}
    assert by_name(seed, "dumbbell curl")["steps"] == {"en": ["Curl."]}


def test_mojibake_is_repaired(seed):
    assert "sled 45° leg press" in names(seed)


def test_duplicate_names_fold_into_the_lowest_id(seed):
    press = by_name(seed, "lever chest press")
    assert press["source_ref"] == "0004"
    assert press["folded_refs"] == ["0005"]


def test_pov_copies_are_absorbed_with_their_base_name(seed):
    # "barbell full squat" (two POV copies) is absorbed into oritank's own Squat.
    assert not any("pov" in n for n in names(seed))
    assert "barbell full squat" not in names(seed)
    squat = by_name(seed, "Squat")
    assert "barbell full squat" in squat["aliases"]
    assert squat["absorbed_refs"] == ["0001", "0002"]


def test_absorbed_dataset_entries_become_aliases(seed):
    assert "weighted pull-up" not in names(seed)
    wpu = by_name(seed, "Weighted pull-up")
    # Its own name already matches "weighted pull-up", so that is not repeated as an Alias.
    assert {"traction lestée", "pullup lest"} <= set(wpu["aliases"])
    assert wpu["is_competition_lift"] is True
    assert wpu["source"] == "oritank"


def test_generic_aliases_attach_to_dataset_entries(seed):
    assert {"chinup", "CU"} <= set(by_name(seed, "chin-up")["aliases"])


def test_variations_point_at_their_parent(seed):
    assert by_name(seed, "Pause squat")["parent_id"] == by_name(seed, "Squat")["id"]
    assert by_name(seed, "Squat")["parent_id"] is None


@pytest.mark.parametrize(
    "name,kind,step",
    [
        ("chin-up", "bodyweight", 1.0),
        ("band assisted pull-up", "assisted", 1.0),
        ("band pull apart", "external", 1.0),
        ("front plank", "timed", 1.0),
        ("front lever", "timed", 1.0),
        ("front lever reps", "bodyweight", 1.0),
        ("dumbbell curl", "external", 2.0),
        ("lever chest press", "external", 5.0),
        ("sled 45° leg press", "external", 5.0),
    ],
)
def test_load_kind_and_step(seed, name, kind, step):
    e = by_name(seed, name)
    assert (e["load_kind"], e["load_step"]) == (kind, step)


def test_weighted_equipment_means_weighted_bodyweight():
    raw = [
        {
            "id": "0099",
            "name": "weighted tricep dips",
            "category": "upper arms",
            "body_part": "upper arms",
            "equipment": "weighted",
            "target": "triceps",
            "muscle_group": "triceps",
            "secondary_muscles": [],
            "instruction_steps": {"en": ["Dip."]},
        }
    ]
    seed = build.build_seed(raw, [], {}, source=build.Source("x/y", "abc"))
    assert seed["exercises"][0]["load_kind"] == "weighted_bodyweight"
    assert seed["exercises"][0]["load_step"] == 1.25


@pytest.mark.parametrize(
    "name,tags",
    [
        ("chin-up", ["Back", "Pull ups", "Upper"]),
        ("lever chest press", ["Upper"]),
        ("sled 45° leg press", ["Lower"]),
        ("front plank", ["Core"]),
        ("run", ["Cardio"]),
        ("band assisted pull-up", ["Back", "Pull ups", "Upper"]),
    ],
)
def test_tags(seed, name, tags):
    assert by_name(seed, name)["tags"] == tags


def test_unknown_parent_is_an_error():
    bad = [dict(OWN[2], parent="nope")]
    with pytest.raises(build.SeedError, match="parent"):
        build.build_seed([], bad, {}, source=build.Source("x/y", "abc"))


def test_absorbing_a_missing_name_is_an_error():
    bad = [dict(OWN[0], absorbs=["no such exercise"])]
    with pytest.raises(build.SeedError, match="absorb"):
        build.build_seed([], bad, {}, source=build.Source("x/y", "abc"))


def test_version_is_a_content_hash(seed):
    raw = json.loads(FIXTURE.read_text(encoding="utf-8"))
    again = build.build_seed(raw, OWN, GENERIC, source=build.Source("x/y", "abc123"))
    assert again["version"] == seed["version"] and len(seed["version"]) == 16
    changed = build.build_seed(raw[:-1], OWN, GENERIC, source=build.Source("x/y", "abc123"))
    assert changed["version"] != seed["version"]


def test_attribution_names_the_source_and_licence(seed):
    assert seed["attribution"]["repository"] == "https://github.com/x/y"
    assert seed["attribution"]["commit"] == "abc123"
    assert seed["attribution"]["licence"] == "MIT"


def test_an_alias_may_not_collide_with_another_exercise_name():
    clash = {"squat": ["Chin-Up"]}  # normalises to the dataset's "chin-up"
    raw = json.loads(FIXTURE.read_text(encoding="utf-8"))
    with pytest.raises(build.SeedError, match="chin up"):
        build.build_seed(raw, OWN, clash, source=build.Source("x/y", "abc"))


def test_an_alias_may_not_point_at_two_exercises():
    clash = {"squat": ["leg day"], "pause-squat": ["Leg-Day"]}
    raw = json.loads(FIXTURE.read_text(encoding="utf-8"))
    with pytest.raises(build.SeedError, match="leg day"):
        build.build_seed(raw, OWN, clash, source=build.Source("x/y", "abc"))


def test_aliases_that_normalise_alike_are_kept_once():
    dupes = {"squat": ["leg day", "Leg-Day", "lég day"]}
    raw = json.loads(FIXTURE.read_text(encoding="utf-8"))
    seed = build.build_seed(raw, OWN, dupes, source=build.Source("x/y", "abc"))
    assert [a for a in by_name(seed, "Squat")["aliases"] if "day" in a] == ["leg day"]


def test_an_alias_equal_to_its_own_name_is_dropped(seed):
    squat = by_name(seed, "Squat")
    assert "squat" not in squat["aliases"]


@pytest.mark.parametrize(
    "name,kind",
    [
        ("push-up to side plank", "bodyweight"),
        ("bodyweight incline side plank", "timed"),
        ("l-sit on floor", "timed"),
        ("hanging leg raise", "bodyweight"),
    ],
)
def test_transitions_into_a_hold_are_not_timed(name, kind):
    assert build.load_kind(name, "body weight") == kind


def test_muscle_up_names_get_the_mu_tag():
    assert build.tags("ring muscle-up transition", "upper arms") == ["MU", "Upper"]


def test_common_mistakes_pass_through_only_when_present(seed):
    assert by_name(seed, "Weighted pull-up")["mistakes"] == {"en": ["Kipping."], "fr": ["Le kip."]}
    assert "mistakes" not in by_name(seed, "Squat")
    assert all("mistakes" not in e for e in seed["exercises"] if e["source"] == "exds")


@pytest.mark.parametrize(
    "mistakes",
    [
        {"en": ["Kipping."]},
        {"en": ["Kipping."], "fr": []},
        {"en": ["Kipping."], "fr": ["Le kip."], "de": ["Kippen."]},
        {"en": [""], "fr": ["Le kip."]},
        {"en": "Kipping.", "fr": "Le kip."},
    ],
)
def test_common_mistakes_need_non_empty_english_and_french_text(mistakes):
    bad = [dict(OWN[0], absorbs=[], mistakes=mistakes)]
    with pytest.raises(build.SeedError, match="mistakes"):
        build.build_seed([], bad, {}, source=build.Source("x/y", "abc"))


def test_every_committed_competition_lift_has_english_and_french_mistakes():
    from importlib import resources

    text = resources.files("oritank.catalog.seed").joinpath("catalog.json").read_text("utf-8")
    lifts = [e for e in json.loads(text)["exercises"] if e["is_competition_lift"]]
    assert len(lifts) == 5
    for lift in lifts:
        assert lift["mistakes"]["en"] and lift["mistakes"]["fr"], lift["name"]


def french(names):
    raw = json.loads(FIXTURE.read_text(encoding="utf-8"))
    return build.build_seed(raw, OWN, GENERIC, source=build.Source("x/y", "abc"), names_fr=names)


def test_french_names_are_shown_and_their_other_spellings_become_aliases():
    seed = french({"oritank:pause-squat": ["Squat avec pause", "squat tempo", "SQUAT AVEC PAUSE"]})
    pause = by_name(seed, "Pause squat")
    assert pause["name_fr"] == "Squat avec pause"
    assert pause["aliases"] == ["squat pause", "squat tempo"]
    assert by_name(seed, "Squat")["name_fr"] is None


@pytest.mark.parametrize(
    "names,message",
    [
        ({"oritank:nope": ["Rien"]}, "unknown exercises"),
        ({"oritank:pause-squat": ["Squat"]}, "French name 'Squat'"),
        ({"oritank:pause-squat": ["Pause", "back squat"]}, "back squat"),
    ],
)
def test_bad_french_names_are_refused(names, message):
    with pytest.raises(build.SeedError, match=message):
        french(names)


def test_every_packaged_exercise_has_a_french_name():
    seed = load_packaged_seed()
    assert [e["name"] for e in seed["exercises"] if not e["name_fr"]] == []
