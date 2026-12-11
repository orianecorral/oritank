"""Exercise Schema media: resolve the hand-checked mapping against wger and Wikimedia Commons.

Pure functions: no network, no database. `scripts/build_media.py` fetches the records and
writes `catalog/seed/media.json`; `seeding.py` re-checks every item with `validate_item`
before it reaches the database.

Rules (issue #32, decisions M1 and M4):
- Only CC BY-SA 3.0/4.0, CC0 1.0 and public domain. Everything else is rejected.
- Nothing credited to free-exercise-db, Gym visual or exercises-dataset.
- Every item has an author, a licence link and a source link, all shown on the Sheet.
- Media are hot-linked over https from `wger.de` and `upload.wikimedia.org` only.
"""

import hashlib
import json
import re
from html.parser import HTMLParser
from urllib.parse import urlsplit, urlunsplit

MEDIA_HOSTS = frozenset({"wger.de", "upload.wikimedia.org"})
LINK_HOSTS = MEDIA_HOSTS | {"commons.wikimedia.org", "creativecommons.org"}

LICENCES = {
    "CC-BY-SA-3.0": "https://creativecommons.org/licenses/by-sa/3.0/",
    "CC-BY-SA-4.0": "https://creativecommons.org/licenses/by-sa/4.0/",
    "CC0-1.0": "https://creativecommons.org/publicdomain/zero/1.0/",
    "PD": "https://commons.wikimedia.org/wiki/Help:Public_domain",
}
# wger identifies licences by numeric id; we match on the licence URL instead.
_WGER_LICENCE_URLS = {
    "creativecommons.org/licenses/by-sa/3.0": "CC-BY-SA-3.0",
    "creativecommons.org/licenses/by-sa/4.0": "CC-BY-SA-4.0",
    "creativecommons.org/publicdomain/zero/1.0": "CC0-1.0",
}
_COMMONS_LICENCES = {
    "cc-by-sa-3.0": "CC-BY-SA-3.0",
    "cc-by-sa-4.0": "CC-BY-SA-4.0",
    "cc0": "CC0-1.0",
    "pd": "PD",
}
_EXCLUDED = re.compile(
    r"free[\s_-]*exercise[\s_-]*db|gym[\s_-]*visual|exercises[\s_-]*dataset", re.I
)
_UNSAFE_CHARS = re.compile(r"[\s\x00-\x1f\x7f\\]")
_VIDEO_SUFFIXES = (".webm", ".ogv", ".mp4")
_FIELDS = {
    "kind",
    "provider",
    "url",
    "thumb_url",
    "licence",
    "licence_url",
    "author",
    "source_url",
}


class MediaError(ValueError):
    def __init__(self, errors: list[str]):
        super().__init__("\n".join(errors))
        self.errors = errors


def is_allowed_url(url, hosts=MEDIA_HOSTS) -> bool:
    """https, an exact allow-listed host, no port and no userinfo, written canonically
    (`https://<host>/...`, no whitespace or control characters) so the text that is checked
    is the text a browser loads. The phone's `isAllowedMediaUrl` applies the same rule."""
    if not isinstance(url, str) or _UNSAFE_CHARS.search(url):
        return False
    if not any(url.startswith(f"https://{host}/") for host in hosts):
        return False
    try:
        parts = urlsplit(url)
        port = parts.port
    except ValueError:
        return False
    return (
        parts.scheme == "https"
        and parts.hostname in hosts
        and parts.netloc == parts.hostname
        and port is None
    )


def _strip_query(url: str | None) -> str | None:
    if not url:
        return None
    parts = urlsplit(url)
    return urlunsplit((parts.scheme, parts.netloc, parts.path, "", ""))


def _licence_key(url: str) -> str:
    key = re.sub(r"^https?://", "", url.strip().lower())
    key = re.sub(r"/deed\.[a-z-]+/?$", "", key)
    return key.rstrip("/")


class _Text(HTMLParser):
    def __init__(self):
        super().__init__()
        self.parts: list[str] = []

    def handle_data(self, data):
        self.parts.append(data)


def html_to_text(html: str | None) -> str:
    parser = _Text()
    parser.feed(html or "")
    parser.close()
    return " ".join("".join(parser.parts).split())


def validate_item(item: dict) -> list[str]:
    """Problems with one resolved item; empty when it may be shown."""
    problems = []
    if set(item) != _FIELDS:
        return [f"fields must be exactly {sorted(_FIELDS)}"]
    if item["kind"] not in ("image", "video"):
        problems.append(f"unknown kind {item['kind']!r}")
    if item["provider"] not in ("wger", "commons"):
        problems.append(f"unknown provider {item['provider']!r}")
    if not is_allowed_url(item["url"]):
        problems.append(f"url not allowed: {item['url']!r}")
    if item["thumb_url"] is not None and not is_allowed_url(item["thumb_url"]):
        problems.append(f"thumbnail url not allowed: {item['thumb_url']!r}")
    if item["licence"] not in LICENCES:
        problems.append(f"licence not allowed: {item['licence']!r}")
    elif item["licence_url"] != LICENCES[item["licence"]]:
        problems.append(f"licence url does not match {item['licence']}")
    author = item["author"]
    if not isinstance(author, str) or not author.strip():
        problems.append("no author")
    elif _EXCLUDED.search(author):
        problems.append(f"credited to an excluded source: {author!r}")
    if not is_allowed_url(item["source_url"], LINK_HOSTS):
        problems.append(f"source url not allowed: {item['source_url']!r}")
    return problems


def _wger(record: dict, kind: str, licences: dict[int, str]) -> tuple[dict, list[str]]:
    problems = []
    credits = [
        record.get("license_author") or "",
        record.get("license_object_url") or "",
        record.get("license_derivative_source_url") or "",
        *(record.get("author_history") or []),
    ]
    if any(_EXCLUDED.search(c) for c in credits):
        problems.append("credited to an excluded source")
    licence = licences.get(record.get("license"))
    thumbs = record.get("thumbnails") or {}
    item = {
        "kind": kind,
        "provider": "wger",
        "url": record.get(kind),
        "thumb_url": thumbs.get("medium") if kind == "image" else None,
        "licence": licence or f"wger licence {record.get('license')!r}",
        "licence_url": LICENCES.get(licence or ""),
        "author": " ".join((record.get("license_author") or "").split()),
        "source_url": f"https://wger.de/en/exercise/{int(record['exercise'])}/view-base",
    }
    return item, problems


def _commons(page: dict) -> dict:
    meta = page.get("extmetadata") or {}
    code = (meta.get("License") or {}).get("value", "")
    licence = _COMMONS_LICENCES.get(code.strip().lower())
    url = _strip_query(page.get("url"))
    return {
        "kind": "video" if (url or "").lower().endswith(_VIDEO_SUFFIXES) else "image",
        "provider": "commons",
        "url": url,
        "thumb_url": _strip_query(page.get("thumburl")),
        "licence": licence or f"commons licence {code!r}",
        "licence_url": LICENCES.get(licence or ""),
        "author": html_to_text((meta.get("Artist") or {}).get("value")),
        "source_url": page.get("descriptionurl"),
    }


def resolve_media(
    mapping: dict,
    *,
    licences: list[dict],
    images: dict[int, dict],
    videos: dict[int, dict],
    commons: dict[str, dict],
) -> dict:
    """Resolve `media_map.json` into the `media.json` seed, or raise MediaError listing every
    problem at once. `licences` is wger's `/api/v2/license/` list."""
    by_id = {}
    for lic in licences:
        code = _WGER_LICENCE_URLS.get(_licence_key(lic["url"]))
        if code:
            by_id[lic["id"]] = code

    out: dict[str, list[dict]] = {}
    errors: list[str] = []
    for key, entry in mapping.items():
        items = entry.get("items") or []
        if not items:
            errors.append(f"{key}: no items")
            continue
        resolved = []
        for ref in items:
            problems: list[str] = []
            if "wger_image" in ref or "wger_video" in ref:
                kind = "image" if "wger_image" in ref else "video"
                ident = ref[f"wger_{kind}"]
                record = (images if kind == "image" else videos).get(ident)
                if record is None:
                    errors.append(f"{key}: wger {kind} {ident} not found")
                    continue
                item, problems = _wger(record, kind, by_id)
                label = f"wger {kind} {ident}"
            elif "commons" in ref:
                page = commons.get(ref["commons"])
                if page is None:
                    errors.append(f"{key}: {ref['commons']} not found on Commons")
                    continue
                item = _commons(page)
                label = ref["commons"]
            else:
                errors.append(f"{key}: unknown reference {ref!r}")
                continue
            problems += validate_item(item)
            if problems:
                errors.append(f"{key}: {label}: " + "; ".join(problems))
            else:
                resolved.append(item)
        out[key] = resolved
    if errors:
        raise MediaError(errors)

    digest = hashlib.sha256(json.dumps(out, sort_keys=True).encode()).hexdigest()
    return {"version": digest[:16], "media": out}
