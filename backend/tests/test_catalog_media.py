"""The media pipeline's licence and URL rules, on small invented fixtures."""

import pytest

from oritank.catalog import media
from oritank.catalog.media import MediaError, resolve_media, validate_item

LICENCES = [
    {"id": 1, "url": "https://creativecommons.org/licenses/by-sa/3.0/deed.en"},
    {"id": 2, "url": "https://creativecommons.org/licenses/by-sa/4.0/deed.en"},
    {"id": 3, "url": "http://creativecommons.org/publicdomain/zero/1.0/"},
    {"id": 4, "url": "https://creativecommons.org/licenses/by/4.0/"},
    {"id": 5, "url": "https://opendatacommons.org/licenses/odbl/"},
]


def image(id_, exercise=10, **extra):
    base = {
        "id": id_,
        "exercise": exercise,
        "image": f"https://wger.de/media/exercise-images/{exercise}/img{id_}.png",
        "thumbnails": {
            "small": f"https://wger.de/media/exercise-images/{exercise}/img{id_}.png.200.png",
            "medium": f"https://wger.de/media/exercise-images/{exercise}/img{id_}.png.400.png",
        },
        "license": 2,
        "license_author": "Ann Artist",
        "license_object_url": "",
        "license_derivative_source_url": "",
        "author_history": ["Ann Artist"],
    }
    base.update(extra)
    return base


def video(id_, exercise=10, **extra):
    base = {
        "id": id_,
        "exercise": exercise,
        "video": f"https://wger.de/media/exercise-video/{exercise}/v{id_}.mp4",
        "license": 2,
        "license_author": "Vic Video",
        "license_object_url": "",
        "license_derivative_source_url": "",
        "author_history": ["Vic Video"],
    }
    base.update(extra)
    return base


def commons(title, licence="cc-by-sa-4.0", artist="<a href='x'>Cara &amp; Co</a>", **extra):
    name = title.removeprefix("File:").replace(" ", "_")
    base = {
        "title": title,
        "url": f"https://upload.wikimedia.org/wikipedia/commons/a/ab/{name}?utm_source=x",
        "thumburl": f"https://upload.wikimedia.org/wikipedia/commons/a/ab/{name}?utm_content=t",
        "descriptionurl": f"https://commons.wikimedia.org/wiki/{name}",
        "extmetadata": {"License": {"value": licence}, "Artist": {"value": artist}},
    }
    base.update(extra)
    return base


def resolve(mapping, images=(), videos=(), pages=()):
    return resolve_media(
        mapping,
        licences=LICENCES,
        images={i["id"]: i for i in images},
        videos={v["id"]: v for v in videos},
        commons={p["title"]: p for p in pages},
    )


def errors_of(mapping, **kw) -> list[str]:
    with pytest.raises(MediaError) as caught:
        resolve(mapping, **kw)
    return caught.value.errors


def test_wger_image_and_video_resolve_in_mapping_order():
    out = resolve(
        {"oritank:squat": {"items": [{"wger_video": 7}, {"wger_image": 3}], "checked": "ok"}},
        images=[image(3)],
        videos=[video(7)],
    )
    items = out["media"]["oritank:squat"]
    assert [i["kind"] for i in items] == ["video", "image"]
    assert items[0] == {
        "kind": "video",
        "provider": "wger",
        "url": "https://wger.de/media/exercise-video/10/v7.mp4",
        "thumb_url": None,
        "licence": "CC-BY-SA-4.0",
        "licence_url": "https://creativecommons.org/licenses/by-sa/4.0/",
        "author": "Vic Video",
        "source_url": "https://wger.de/en/exercise/10/view-base",
    }
    assert items[1]["thumb_url"].endswith(".400.png")
    assert len(out["version"]) == 16


def test_the_version_changes_with_the_content():
    a = resolve({"k": {"items": [{"wger_image": 3}]}}, images=[image(3)])
    b = resolve({"k": {"items": [{"wger_image": 3}]}}, images=[image(3, license_author="Bo")])
    assert a["version"] != b["version"]


def test_cc0_is_accepted_and_its_http_licence_url_becomes_https():
    out = resolve({"k": {"items": [{"wger_image": 3}]}}, images=[image(3, license=3)])
    item = out["media"]["k"][0]
    assert item["licence"] == "CC0-1.0"
    assert item["licence_url"] == "https://creativecommons.org/publicdomain/zero/1.0/"


def test_cc_by_sa_3_is_accepted():
    out = resolve({"k": {"items": [{"wger_image": 3}]}}, images=[image(3, license=1)])
    assert out["media"]["k"][0]["licence"] == "CC-BY-SA-3.0"


@pytest.mark.parametrize("licence", [4, 5, 99])
def test_cc_by_odbl_and_unknown_licences_are_rejected(licence):
    errors = errors_of({"k": {"items": [{"wger_image": 3}]}}, images=[image(3, license=licence)])
    assert len(errors) == 1 and "licence" in errors[0]


@pytest.mark.parametrize(
    "extra",
    [
        {"license_author": "yuhonas/free-exercise-db"},
        {"author_history": ["someone", "Free Exercise DB"]},
        {"license_object_url": "https://github.com/yuhonas/free-exercise-db"},
        {"license_derivative_source_url": "https://github.com/yuhonas/free-exercise-db/x.jpg"},
        {"license_author": "Gym visual"},
        {"license_author": "GymVisual.com"},
    ],
)
def test_free_exercise_db_and_gym_visual_credits_are_rejected(extra):
    errors = errors_of({"k": {"items": [{"wger_image": 3}]}}, images=[image(3, **extra)])
    assert "excluded source" in errors[0]


@pytest.mark.parametrize("author", ["", "   ", None])
def test_an_item_without_an_author_is_rejected(author):
    errors = errors_of(
        {"k": {"items": [{"wger_image": 3}]}}, images=[image(3, license_author=author)]
    )
    assert "author" in errors[0]


@pytest.mark.parametrize(
    "url",
    [
        "http://wger.de/media/x.png",
        "https://evil.example/media/x.png",
        "https://wger.de.evil.example/x.png",
        "https://user@wger.de/x.png",
        "https://wger.de:8443/x.png",
        "javascript:alert(1)",
        "//wger.de/x.png",
        "HTTPS://wger.de/x.png",
        "https://WGER.de/x.png",
        "https://wger.de",
        "https://wger.de#@evil.example/x.png",
        "https://wger.de?@evil.example",
        "https://wger.de/x.png\n",
        "https://wger.de/x y.png",
        " https://wger.de/x.png",
    ],
)
def test_a_url_off_the_https_allow_list_is_rejected(url):
    errors = errors_of({"k": {"items": [{"wger_image": 3}]}}, images=[image(3, image=url)])
    assert "url" in errors[0]


def test_a_bad_thumbnail_is_rejected():
    bad = image(3, thumbnails={"medium": "http://wger.de/t.png"})
    assert "url" in errors_of({"k": {"items": [{"wger_image": 3}]}}, images=[bad])[0]


def test_a_missing_thumbnail_is_allowed():
    out = resolve({"k": {"items": [{"wger_image": 3}]}}, images=[image(3, thumbnails=None)])
    assert out["media"]["k"][0]["thumb_url"] is None


def test_missing_ids_and_titles_are_reported():
    errors = errors_of(
        {"k": {"items": [{"wger_image": 3}, {"wger_video": 4}, {"commons": "File:Nope.gif"}]}}
    )
    assert len(errors) == 3
    assert all("not found" in e for e in errors)


def test_all_errors_are_reported_together():
    errors = errors_of(
        {
            "a": {"items": [{"wger_image": 3}]},
            "b": {"items": [{"wger_video": 4}]},
            "c": {"items": [{"somewhere": 1}]},
            "d": {"items": []},
        },
        images=[image(3, license=4)],
        videos=[video(4, license_author="")],
    )
    assert len(errors) == 4
    assert errors[0].startswith("a:") and errors[3].startswith("d:")


def test_commons_licence_codes_map_and_artist_html_is_stripped():
    out = resolve(
        {
            "k": {
                "items": [
                    {"commons": "File:Squat.gif"},
                    {"commons": "File:Old.png"},
                    {"commons": "File:Zero.png"},
                    {"commons": "File:Free.gif"},
                ]
            }
        },
        pages=[
            commons("File:Squat.gif"),
            commons("File:Old.png", licence="cc-by-sa-3.0"),
            commons("File:Zero.png", licence="cc0"),
            commons("File:Free.gif", licence="pd", artist="<b>Pat</b> at <i>Wiki</i>"),
        ],
    )
    squat, old, zero, free = out["media"]["k"]
    assert squat == {
        "kind": "image",
        "provider": "commons",
        "url": "https://upload.wikimedia.org/wikipedia/commons/a/ab/Squat.gif",
        "thumb_url": "https://upload.wikimedia.org/wikipedia/commons/a/ab/Squat.gif",
        "licence": "CC-BY-SA-4.0",
        "licence_url": "https://creativecommons.org/licenses/by-sa/4.0/",
        "author": "Cara & Co",
        "source_url": "https://commons.wikimedia.org/wiki/Squat.gif",
    }
    assert (old["licence"], zero["licence"]) == ("CC-BY-SA-3.0", "CC0-1.0")
    assert free["licence"] == "PD" and free["author"] == "Pat at Wiki"
    assert free["licence_url"] == media.LICENCES["PD"]


@pytest.mark.parametrize("licence", ["cc-by-4.0", "cc-by-nc-sa-4.0", "fair use", ""])
def test_commons_non_open_licences_are_rejected(licence):
    errors = errors_of(
        {"k": {"items": [{"commons": "File:X.gif"}]}}, pages=[commons("File:X.gif", licence)]
    )
    assert "licence" in errors[0]


def test_a_commons_video_is_a_video():
    out = resolve(
        {"k": {"items": [{"commons": "File:Lift.webm"}]}}, pages=[commons("File:Lift.webm")]
    )
    assert out["media"]["k"][0]["kind"] == "video"


def test_a_commons_file_without_an_artist_is_rejected():
    page = commons("File:X.gif")
    del page["extmetadata"]["Artist"]
    errors = errors_of({"k": {"items": [{"commons": "File:X.gif"}]}}, pages=[page])
    assert "author" in errors[0]


def test_a_commons_file_on_another_host_is_rejected():
    page = commons("File:X.gif", url="https://example.org/X.gif", thumburl=None)
    errors = errors_of({"k": {"items": [{"commons": "File:X.gif"}]}}, pages=[page])
    assert "url" in errors[0]


GOOD = {
    "kind": "image",
    "provider": "wger",
    "url": "https://wger.de/media/x.png",
    "thumb_url": None,
    "licence": "CC0-1.0",
    "licence_url": "https://creativecommons.org/publicdomain/zero/1.0/",
    "author": "Ann",
    "source_url": "https://wger.de/en/exercise/1/view-base",
}


def test_validate_item_accepts_a_resolved_item():
    assert validate_item(GOOD) == []


@pytest.mark.parametrize(
    "change",
    [
        {"kind": "audio"},
        {"provider": "youtube"},
        {"url": "https://example.org/x.png"},
        {"thumb_url": "javascript:alert(1)"},
        {"licence": "CC-BY-4.0"},
        {"licence_url": "https://evil.example/"},
        {"author": ""},
        {"author": "free-exercise-db"},
        {"source_url": "http://wger.de/en/exercise/1"},
        {"source_url": "https://evil.example/"},
        {"url": 42},
    ],
)
def test_validate_item_rejects_tampered_items(change):
    assert validate_item({**GOOD, **change}) != []


def test_validate_item_rejects_unknown_or_missing_fields():
    assert validate_item({**GOOD, "extra": 1}) != []
    assert validate_item({k: v for k, v in GOOD.items() if k != "author"}) != []
