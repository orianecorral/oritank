"""Turn exercises-dataset records and oritank's own entries into the catalog seed.

Pure functions: no network, no database. `scripts/build_catalog.py` downloads the pinned
dataset and writes the result to `catalog/seed/catalog.json`.

Only the MIT-licensed text is used. The dataset's media (images, GIFs, media ids and the
Gym visual attribution that goes with them) is never copied into the seed.
"""

import hashlib
import json
import re
import uuid
from collections import defaultdict
from dataclasses import dataclass

from oritank.catalog.text import normalise_name

NAMESPACE = uuid.UUID("6f1d2c1e-5a7b-4f0e-9a51-0e7a1c4b2d90")
LANGUAGES = ("en", "fr")

_POV = re.compile(r"\s*\((?:side|back|front)\s+pov\)\s*$", re.IGNORECASE)
_MOJIBAKE = {"в°": "°"}

_TIMED_EXACT = {"front lever", "back lever", "dead hang", "human flag", "planche"}
_TIMED = re.compile(r"\bplank$|\bplank \(|\bhold\b|\bl-sit\b|\bwall sit\b")
_PULL_UP = re.compile(r"\b(pull-?\s?ups?|chin-?\s?ups?)\b")
_MUSCLE_UP = re.compile(r"\bmuscle-?\s?ups?\b")

_BODYWEIGHT_EQUIPMENT = {"body weight", "stability ball", "bosu ball", "roller", "wheel roller"}
_STEPS = {
    "barbell": 2.5,
    "ez barbell": 2.5,
    "olympic barbell": 2.5,
    "trap bar": 2.5,
    "smith machine": 2.5,
    "dumbbell": 2.0,
    "kettlebell": 2.0,
    "cable": 5.0,
    "leverage machine": 5.0,
    "sled machine": 5.0,
}
_BODY_PART_TAGS = {
    "chest": ["Upper"],
    "shoulders": ["Upper"],
    "upper arms": ["Upper"],
    "lower arms": ["Upper"],
    "neck": ["Upper"],
    "back": ["Upper", "Back"],
    "upper legs": ["Lower"],
    "lower legs": ["Lower"],
    "waist": ["Core"],
    "cardio": ["Cardio"],
}


class SeedError(ValueError):
    pass


@dataclass(frozen=True)
class Source:
    repository: str  # "owner/name" on GitHub
    commit: str


def exercise_id(key: str) -> str:
    """Deterministic id: rebuilding the seed never changes an Exercise's identity."""
    return str(uuid.uuid5(NAMESPACE, key))


def clean_name(name: str) -> str:
    for bad, good in _MOJIBAKE.items():
        name = name.replace(bad, good)
    return " ".join(name.split()).lower()


def base_name(name: str) -> str:
    """The name with any "(side pov)"-style camera suffix removed."""
    return _POV.sub("", clean_name(name)).strip()


def load_kind(name: str, equipment: str) -> str:
    if equipment == "weighted" or (equipment == "body weight" and "weighted" in name):
        return "weighted_bodyweight"
    if equipment == "assisted" or (equipment in {"band", "resistance band"} and "assisted" in name):
        return "assisted"
    if equipment in _BODYWEIGHT_EQUIPMENT:
        is_hold = name in _TIMED_EXACT or (_TIMED.search(name) and " to " not in name)
        return "timed" if is_hold else "bodyweight"
    return "external"


def load_step(kind: str, equipment: str) -> float:
    if kind == "weighted_bodyweight":
        return 1.25
    if kind == "external":
        return _STEPS.get(equipment, 1.0)
    return 1.0


def tags(name: str, body_part: str) -> list[str]:
    found = set(_BODY_PART_TAGS.get(body_part, []))
    if _PULL_UP.search(name):
        found.add("Pull ups")
    if _MUSCLE_UP.search(name):
        found.add("MU")
    return sorted(found)


def _unique(items) -> list[str]:
    seen, out = set(), []
    for item in items:
        if item not in seen:
            seen.add(item)
            out.append(item)
    return out


def _dataset_entry(record: dict, folded: list[str], generic: dict) -> dict:
    name = base_name(record["name"])
    equipment = record["equipment"]
    kind = load_kind(name, equipment)
    steps = record.get("instruction_steps") or {}
    return {
        "id": exercise_id(f"exds:{record['id']}"),
        "source": "exds",
        "source_ref": record["id"],
        "name": name,
        "parent_id": None,
        "load_kind": kind,
        "load_step": load_step(kind, equipment),
        "body_part": record["body_part"],
        "equipment": equipment,
        "muscles": {
            "target": record.get("target"),
            "group": record.get("muscle_group"),
            "secondary": list(record.get("secondary_muscles") or []),
        },
        "steps": {lang: list(steps[lang]) for lang in LANGUAGES if steps.get(lang)},
        "tags": tags(name, record["body_part"]),
        "aliases": _unique(generic.get(f"exds:{record['id']}", [])),
        "is_competition_lift": False,
        "folded_refs": folded,
        "absorbed_refs": [],
    }


def _check_aliases(exercises: list[dict]) -> None:
    """Every name and Alias must point at exactly one Exercise once normalised."""
    owner: dict[str, str] = {}
    for e in exercises:
        owner[normalise_name(e["name"])] = e["id"]
    for e in exercises:
        if e["name_fr"] and owner.setdefault(normalise_name(e["name_fr"]), e["id"]) != e["id"]:
            raise SeedError(f"French name {e['name_fr']!r} already names another exercise")
    for e in exercises:
        own_name = normalise_name(e["name"])
        kept = []
        seen = {own_name, normalise_name(e["name_fr"] or e["name"])}
        for alias in e["aliases"]:
            key = normalise_name(alias)
            if key in seen:
                continue  # redundant: the name or an earlier Alias already matches
            seen.add(key)
            if owner.setdefault(key, e["id"]) != e["id"]:
                raise SeedError(f"alias {key!r} of {e['name']!r} already names another exercise")
            kept.append(alias)
        e["aliases"] = kept


def _mistakes(entry: dict) -> dict[str, list[str]]:
    """Our own Common mistakes text: non-empty en and fr lists of non-empty strings."""
    mistakes = entry["mistakes"]
    ok = (
        isinstance(mistakes, dict)
        and set(mistakes) == set(LANGUAGES)
        and all(
            isinstance(lines, list)
            and lines
            and all(isinstance(t, str) and t.strip() for t in lines)
            for lines in mistakes.values()
        )
    )
    if not ok:
        raise SeedError(f"{entry['slug']}: mistakes need non-empty en and fr text")
    return {lang: list(mistakes[lang]) for lang in LANGUAGES}


def _add_french(exercises: list[dict], names: dict[str, list[str]]) -> None:
    """Give each Exercise its French display name; the other French names become Aliases."""
    left = dict(names)
    for e in exercises:
        name_fr, *aliases = left.pop(f"{e['source']}:{e['source_ref']}", [None])
        e["name_fr"] = name_fr
        e["aliases"] = _unique([*e["aliases"], *aliases])
    if left:
        raise SeedError(f"French names for unknown exercises: {sorted(left)[:5]}")


def build_seed(
    raw: list[dict],
    own: list[dict],
    generic: dict,
    *,
    source: Source,
    names_fr: dict[str, list[str]] | None = None,
) -> dict:
    """Build the seed.

    `own` holds oritank's hand-written entries. Each can name dataset exercises it `absorbs`
    (they become Aliases and are not emitted separately) and a `parent` slug for Variations.
    `generic` maps "oritank:<slug>" / "<slug>" or "exds:<id>" to extra Aliases.
    `names_fr` maps "<source>:<ref>" to the French name followed by other French spellings.
    """
    groups: dict[str, list[dict]] = defaultdict(list)
    for record in raw:
        groups[base_name(record["name"])].append(record)
    for records in groups.values():
        records.sort(key=lambda r: r["id"])

    absorbed: dict[str, list[str]] = {}
    for entry in own:
        for name in entry.get("absorbs", []):
            key = base_name(name)
            if key not in groups:
                raise SeedError(f"{entry['slug']}: cannot absorb unknown exercise {name!r}")
            absorbed[key] = [r["id"] for r in groups[key]]

    slugs = {entry["slug"] for entry in own}
    exercises = []
    for entry in own:
        parent = entry.get("parent")
        if parent is not None and parent not in slugs:
            raise SeedError(f"{entry['slug']}: unknown parent {parent!r}")
        absorbed_names = [base_name(n) for n in entry.get("absorbs", [])]
        extra = {"mistakes": _mistakes(entry)} if "mistakes" in entry else {}
        exercises.append(
            {
                "id": exercise_id(f"oritank:{entry['slug']}"),
                "source": "oritank",
                "source_ref": entry["slug"],
                "name": entry["name"],
                "parent_id": exercise_id(f"oritank:{parent}") if parent else None,
                "load_kind": entry["load_kind"],
                "load_step": float(entry["load_step"]),
                "body_part": entry["body_part"],
                "equipment": entry["equipment"],
                "muscles": entry["muscles"],
                "steps": {
                    lang: entry["steps"][lang] for lang in LANGUAGES if lang in entry["steps"]
                },
                "tags": sorted(entry["tags"]),
                "aliases": _unique(
                    [*entry.get("aliases", []), *absorbed_names, *generic.get(entry["slug"], [])]
                ),
                "is_competition_lift": bool(entry.get("competition_lift", False)),
                "folded_refs": [],
                "absorbed_refs": sorted(i for n in absorbed_names for i in absorbed[n]),
                **extra,
            }
        )

    for key, records in sorted(groups.items(), key=lambda kv: kv[1][0]["id"]):
        if key in absorbed:
            continue
        exercises.append(_dataset_entry(records[0], [r["id"] for r in records[1:]], generic))

    _add_french(exercises, names_fr or {})
    _check_aliases(exercises)

    attribution = {
        "dataset": "exercises-dataset",
        "repository": f"https://github.com/{source.repository}",
        "commit": source.commit,
        "licence": "MIT",
        "notice": (
            "Exercise names and instructions from exercises-dataset, "
            "Copyright (c) 2026 Hasan Emir Yıldırım, MIT License. Its media is not used."
        ),
    }
    digest = hashlib.sha256(
        json.dumps([exercises, attribution], sort_keys=True, ensure_ascii=False).encode()
    ).hexdigest()
    return {"version": digest[:16], "attribution": attribution, "exercises": exercises}
