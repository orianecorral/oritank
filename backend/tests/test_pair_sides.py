"""A unilateral set is two rows (left, right); PRs and e1RM count it as its weaker side."""

from oritank.training_math import LoggedSet, pair_sides, personal_records


def side(id_, side_, reps, rpe=None, pair="b1:0", **extra):
    return LoggedSet(
        id=id_,
        exercise_id="lunge",
        set_type="working",
        load_kg=20.0,
        reps=reps,
        rpe=rpe,
        side=side_,
        pair_key=pair,
        **extra,
    )


def test_bilateral_sets_pass_through_untouched():
    plain = LoggedSet(id="a", exercise_id="squat", set_type="working", load_kg=100, reps=5)
    assert pair_sides([plain]) == [plain]


def test_a_pair_counts_as_the_side_with_fewer_reps():
    left, right = side("l", "left", 8), side("r", "right", 6)
    [pair] = pair_sides([left, right])
    assert (pair.id, pair.reps, pair.side) == ("r", 6, None)


def test_on_equal_reps_the_harder_side_counts():
    [pair] = pair_sides([side("l", "left", 6, rpe=9.0), side("r", "right", 6, rpe=8.0)])
    assert pair.id == "l" and pair.rpe == 9.0
    [pair] = pair_sides([side("l", "left", 6), side("r", "right", 6, rpe=7.0)])
    assert pair.id == "r"
    [pair] = pair_sides([side("l", "left", 6), side("r", "right", 6)])
    assert pair.id == "l"


def test_missing_reps_count_as_zero():
    [pair] = pair_sides([side("l", "left", None), side("r", "right", 5)])
    assert pair.id == "l"


def test_a_pair_is_uncounted_when_either_side_is():
    [pair] = pair_sides([side("l", "left", 5), side("r", "right", 8, uncounted=True)])
    assert pair.id == "l" and pair.uncounted is True


def test_an_incomplete_pair_is_dropped_and_order_is_kept():
    first = LoggedSet(id="a", exercise_id="lunge", set_type="working", reps=3)
    rows = [
        side("l1", "left", 5, pair="b1:0"),
        first,
        side("r1", "right", 7, pair="b1:0"),
        side("l2", "left", 4, pair="b1:1"),
    ]
    assert [s.id for s in pair_sides(rows)] == ["l1", "a"]


def test_prs_reuse_the_paired_sets():
    rows = [side("l", "left", 8), side("r", "right", 6)]
    records = personal_records("lunge", "external", pair_sides(rows))
    assert [(m.reps, m.set_id) for m in records.rep_maxes] == [(6, "r")]
