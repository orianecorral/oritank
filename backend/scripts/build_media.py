"""Rebuild src/oritank/catalog/seed/media.json from the hand-checked media_map.json.

    uv run python scripts/build_media.py

Fetches only the wger images and videos and the Commons files the mapping names, plus
wger's licence list, all over https. `oritank.catalog.media.resolve_media` applies the
licence, credit and host rules; if any item fails, nothing is written. Review the diff of
media.json in a pull request, and look at every new file before adding it to the mapping.
"""

import json
import sys
import urllib.error
import urllib.parse
import urllib.request
from pathlib import Path

from oritank.catalog.build import exercise_id
from oritank.catalog.media import MediaError, resolve_media

SEED_DIR = Path(__file__).resolve().parent.parent / "src" / "oritank" / "catalog" / "seed"
WGER = "https://wger.de/api/v2"
COMMONS = "https://commons.wikimedia.org/w/api.php"
USER_AGENT = "oritank-media-pipeline/1.0 (https://github.com/orianecorral/oritank)"


def get_json(url: str):  # pragma: no cover - network
    if not url.startswith(("https://wger.de/", "https://commons.wikimedia.org/")):
        raise ValueError(f"refusing to fetch {url}")
    request = urllib.request.Request(url, headers={"User-Agent": USER_AGENT})  # noqa: S310
    try:
        with urllib.request.urlopen(request, timeout=60) as response:  # noqa: S310 (checked above)
            return json.load(response)
    except urllib.error.HTTPError as error:
        if error.code == 404:
            return None
        raise


def fetch_commons(titles: list[str]) -> dict[str, dict]:  # pragma: no cover - network
    pages: dict[str, dict] = {}
    for start in range(0, len(titles), 40):
        query = urllib.parse.urlencode(
            {
                "action": "query",
                "format": "json",
                "prop": "imageinfo",
                "iiprop": "url|extmetadata",
                "iiurlwidth": "480",
                "titles": "|".join(titles[start : start + 40]),
            }
        )
        body = get_json(f"{COMMONS}?{query}")
        for page in body["query"]["pages"].values():
            if page.get("imageinfo"):
                pages[page["title"]] = {"title": page["title"], **page["imageinfo"][0]}
    return pages


def main() -> int:  # pragma: no cover - network
    mapping = json.loads((SEED_DIR / "media_map.json").read_text(encoding="utf-8"))
    catalog = json.loads((SEED_DIR / "catalog.json").read_text(encoding="utf-8"))
    ids = {e["id"] for e in catalog["exercises"]}
    unknown = [key for key in mapping if exercise_id(key) not in ids]
    if unknown:
        print(f"not in catalog.json: {unknown}", file=sys.stderr)
        return 1

    refs = [ref for entry in mapping.values() for ref in entry["items"]]
    image_ids = sorted({r["wger_image"] for r in refs if "wger_image" in r})
    video_ids = sorted({r["wger_video"] for r in refs if "wger_video" in r})
    titles = sorted({r["commons"] for r in refs if "commons" in r})

    licences = get_json(f"{WGER}/license/?format=json&limit=100")["results"]
    images = {i: get_json(f"{WGER}/exerciseimage/{int(i)}/?format=json") for i in image_ids}
    videos = {i: get_json(f"{WGER}/video/{int(i)}/?format=json") for i in video_ids}
    try:
        seed = resolve_media(
            mapping,
            licences=licences,
            images={k: v for k, v in images.items() if v},
            videos={k: v for k, v in videos.items() if v},
            commons=fetch_commons(titles),
        )
    except MediaError as error:
        print("media.json NOT written:", *error.errors, sep="\n  ", file=sys.stderr)
        return 1
    out = SEED_DIR / "media.json"
    out.write_text(json.dumps(seed, ensure_ascii=False, indent=1) + "\n", encoding="utf-8")
    count = sum(len(items) for items in seed["media"].values())
    print(f"wrote {count} items for {len(seed['media'])} exercises, version {seed['version']}")
    return 0


if __name__ == "__main__":  # pragma: no cover
    sys.exit(main())
