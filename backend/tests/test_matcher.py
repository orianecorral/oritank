"""The Alias matcher every import uses (issue #27). Pure: no database."""

import pytest

from oritank.catalog.matcher import Entry, MatchIndex, match, match_key


@pytest.mark.parametrize(
    ("written", "key"),
    [
        # French, accents and plurals
        ("Tractions lestées", "traction lestee"),
        ("traction lestee", "traction lestee"),
        ("Développé couché", "developpe couche"),
        ("Dips lestés", "dip leste"),
        ("Genoux", "genou"),
        # English plurals
        ("Chin-ups", "chin up"),
        ("Pull Ups", "pull up"),
        ("Squats", "squat"),
        ("Hip thrusts", "hip thrust"),
        ("Body flies", "body fly"),
        # words that only look plural
        ("Bench press", "bench press"),
        ("Biceps curl", "bicep curl"),
        ("Hollow rock abs", "hollow rock abs"),
        ("Nautilus", "nautilus"),
        ("Box squat", "box squat"),
        # parenthesised notes and punctuation
        ("Squat (pause 2s)", "squat"),
        ("Tractions lestées (prise large) !", "traction lestee"),
        ("  MU   strict!! ", "mu strict"),
        ("Dips [lestés]", "dip"),
        ("", ""),
    ],
)
def test_match_key(written, key):
    assert match_key(written) == key


def test_singular_and_plural_spellings_share_a_key():
    assert match_key("Tractions lestées (pause 2s)") == match_key("traction lestee")
    assert match_key("Muscle-ups") == match_key("muscle up")


SQUAT = Entry("squat", "Squat", aliases=("squat barre",))
PAUSE = Entry("pause", "Pause squat")
BOX = Entry("box", "Box squat")
WPU = Entry("wpu", "Weighted pull-up", aliases=("tractions lestées",))
WCU = Entry("wcu", "Weighted chin-up", aliases=("CU lesté",))
DIP = Entry("dip", "Weighted dip", aliases=("dips lestés",))
KNEES = Entry("knees", "barbell squat (on knees)")
CATALOG = [SQUAT, PAUSE, BOX, WPU, WCU, DIP, KNEES]


def one(name, entries=CATALOG):
    [result] = match([name], entries)
    assert result.name == name
    return result


def test_an_exact_name_or_alias_is_applied():
    assert one("squat").exact.exercise_id == "squat"
    assert one("Tractions lestées").exact.exercise_id == "wpu"
    assert one("traction lestee").exact.exercise_id == "wpu"
    assert one("DIPS LESTES").exact.exercise_id == "dip"
    assert one("Squat (pause 2s)").exact.exercise_id == "squat"
    assert one("Squat (pause 2s)").candidates == []


def test_parentheses_that_are_part_of_a_name_still_match_exactly():
    assert one("Barbell squat (on knees)").exact.exercise_id == "knees"


def test_a_close_match_is_never_applied():
    result = one("Squatt pause")
    assert result.exact is None
    assert result.candidates[0].exercise_id == "pause"
    assert len(result.candidates) <= 3
    scores = [c.score for c in result.candidates]
    assert scores == sorted(scores, reverse=True)
    assert all(0 < s < 1 for s in scores)


def test_at_most_three_candidates_best_first():
    result = one("squat with a pause")
    assert result.exact is None
    assert [c.exercise_id for c in result.candidates][:1] == ["pause"]
    assert len(result.candidates) == 3


def test_a_name_that_is_only_a_note_matches_nothing():
    result = one("(pause 2s)")
    assert result.exact is None and result.candidates == []


def test_nothing_close_gives_no_candidates():
    result = one("zzzz qqqq")
    assert result.exact is None and result.candidates == []


def test_an_athlete_alias_beats_a_shared_one():
    mine = Entry("mine", "My squat", athlete_aliases=("squat barre",))
    result = one("Squat barre", [*CATALOG, mine])
    assert result.exact.exercise_id == "mine"
    assert result.exact.name == "My squat"


def test_two_exercises_on_one_key_go_to_review():
    twin = Entry("twin", "Squats")
    result = one("squat", [*CATALOG, twin])
    assert result.exact is None
    assert {c.exercise_id for c in result.candidates[:2]} == {"squat", "twin"}


def test_two_athlete_aliases_on_one_key_go_to_review():
    a = Entry("a", "A", athlete_aliases=("thing",))
    b = Entry("b", "B", athlete_aliases=("things",))
    result = one("thing", [a, b])
    assert result.exact is None
    assert {c.exercise_id for c in result.candidates} == {"a", "b"}


def test_an_index_is_reusable_and_keeps_input_order():
    index = MatchIndex(CATALOG)
    results = index.match_all(["Weighted dip", "nope nope", "CU lesté"])
    assert [r.name for r in results] == ["Weighted dip", "nope nope", "CU lesté"]
    assert results[0].exact.exercise_id == "dip"
    assert results[2].exact.exercise_id == "wcu"


def test_a_large_catalog_stays_fast():
    import time

    big = [Entry(f"e{i}", f"cable exercise number {i} variant") for i in range(1500)]
    index = MatchIndex([*big, *CATALOG])
    start = time.perf_counter()
    index.match_all([f"cable exrcise numbr {i}" for i in range(100)])
    assert time.perf_counter() - start < 5
