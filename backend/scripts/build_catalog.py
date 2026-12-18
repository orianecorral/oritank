"""Rebuild src/oritank/catalog/seed/catalog.json from the pinned exercises-dataset commit.

    uv run python scripts/build_catalog.py

Only the MIT-licensed text is read. Upgrading the dataset means changing COMMIT here and
reviewing the diff of catalog.json in a pull request.
"""

import hashlib
import json
import sys
import urllib.request
from pathlib import Path

from oritank.catalog.build import Source, build_seed

REPOSITORY = "hasaneyldrm/exercises-dataset"
COMMIT = "7455efae41b330c265e7cd4b78dfa848e7ce5ebd"
URL = f"https://raw.githubusercontent.com/{REPOSITORY}/{COMMIT}/data/exercises.json"
SEED_DIR = Path(__file__).resolve().parent.parent / "src" / "oritank" / "catalog" / "seed"


def main() -> int:
    with urllib.request.urlopen(URL, timeout=120) as response:  # noqa: S310 (fixed https URL)
        payload = response.read()
    print(f"downloaded {len(payload):,} bytes, sha256 {hashlib.sha256(payload).hexdigest()[:16]}")
    raw = json.loads(payload)
    own = json.loads((SEED_DIR / "oritank_entries.json").read_text(encoding="utf-8"))
    generic = json.loads((SEED_DIR / "generic_aliases.json").read_text(encoding="utf-8"))
    names_fr = json.loads((SEED_DIR / "names_fr.json").read_text(encoding="utf-8"))
    seed = build_seed(raw, own, generic, source=Source(REPOSITORY, COMMIT), names_fr=names_fr)
    out = SEED_DIR / "catalog.json"
    out.write_text(json.dumps(seed, ensure_ascii=False, indent=1) + "\n", encoding="utf-8")
    print(f"wrote {len(seed['exercises'])} exercises, version {seed['version']}, to {out}")
    return 0


if __name__ == "__main__":
    sys.exit(main())
