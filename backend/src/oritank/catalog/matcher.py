"""The Alias matcher: turns a written Exercise name into an Exercise (decision P3).

Every import (Program spreadsheets, Hevy, later ones) goes through this one module. It is
pure: callers pass the Athlete's effective catalog as `Entry` rows (see
`oritank.catalog.personal.match_entries`).

- An **exact** match is one Exercise whose name or Alias has the same `match_key` as the
  written name. Athlete Aliases beat shared ones. Several Exercises on one key are not exact:
  the name goes to review.
- Otherwise the result carries up to three **candidates**, best first. A close match is
  never applied: the Athlete confirms it on the review screen, which records an Alias so the
  next import is exact.
"""

import re
from dataclasses import dataclass, field
from difflib import SequenceMatcher
from functools import lru_cache

from oritank.catalog.text import normalise_name

_NOTES = re.compile(r"\([^)]*\)|\[[^\]]*\]")
# Short words that end in s without being plurals (French and English).
_NOT_PLURAL = frozenset({"abs", "bras", "corps", "dos", "gras", "pas", "sans"})
TOP = 3
# Below this a name is not worth showing as a candidate.
MIN_SCORE = 0.35
# Two words count as the same word in the token score from this ratio up ("squatt", "squat").
_SAME_WORD = 0.8


def _singular(word: str) -> str:
    if word in _NOT_PLURAL or word.isdigit():
        return word
    if len(word) >= 4 and word.endswith("ies"):
        return word[:-3] + "y"
    if word.endswith(("ss", "us", "is")):
        return word
    if len(word) >= 3 and word.endswith("s"):
        return word[:-1]
    if len(word) >= 4 and word.endswith("x"):
        return word[:-1]
    return word


def _key(text: str) -> str:
    return " ".join(_singular(w) for w in normalise_name(text).split())


def match_key(text: str) -> str:
    """The form two spellings of one name share: parenthesised notes dropped, lowercase, no
    accents or punctuation, each word singular. "Tractions lestées (pause 2s)" and
    "traction lestee" give the same key."""
    return _key(_NOTES.sub(" ", text))


@dataclass(frozen=True)
class Entry:
    """One Exercise as the matcher sees it."""

    exercise_id: str
    name: str
    aliases: tuple[str, ...] = ()  # shared Aliases (and the shared name after a rename)
    athlete_aliases: tuple[str, ...] = ()  # the Athlete's own: display names, confirmed spellings


@dataclass(frozen=True)
class Candidate:
    exercise_id: str
    name: str
    score: float


@dataclass(frozen=True)
class MatchResult:
    name: str
    exact: Candidate | None = None
    candidates: list[Candidate] = field(default_factory=list)


@dataclass
class _Keyed:
    entry: Entry
    keys: list[str]
    tokens: list[frozenset[str]]


class MatchIndex:
    """The catalog prepared once for many names (one import)."""

    def __init__(self, entries: list[Entry]) -> None:
        self._entries = list(entries)
        # key -> exercise ids, per tier. Full keys (notes kept) are tried before bare keys, so a
        # name whose parentheses are part of it ("Barbell squat (on knees)") still matches.
        self._athlete: tuple[dict[str, set[int]], dict[str, set[int]]] = ({}, {})
        self._shared: tuple[dict[str, set[int]], dict[str, set[int]]] = ({}, {})
        self._keyed: list[_Keyed] = []
        for i, entry in enumerate(self._entries):
            shared = (entry.name, *entry.aliases)
            for tier, names in ((self._shared, shared), (self._athlete, entry.athlete_aliases)):
                for written in names:
                    tier[0].setdefault(_key(written), set()).add(i)
                    tier[1].setdefault(match_key(written), set()).add(i)
            keys = sorted({match_key(n) for n in (*shared, *entry.athlete_aliases)} - {""})
            self._keyed.append(_Keyed(entry, keys, [frozenset(k.split()) for k in keys]))

    def match(self, name: str) -> MatchResult:
        full, bare = _key(name), match_key(name)
        if not bare:
            return MatchResult(name)
        tied: set[int] = set()
        for level, key in ((0, full), (1, bare)):
            for tier in (self._athlete, self._shared):
                ids = tier[level].get(key, set())
                if len(ids) == 1:
                    [i] = ids
                    return MatchResult(name, exact=self._candidate(i, 1.0))
                if ids:
                    tied = ids
                    break
            if tied:
                break
        return MatchResult(name, candidates=self._close(bare, tied))

    def match_all(self, names: list[str]) -> list[MatchResult]:
        return [self.match(n) for n in names]

    def _candidate(self, i: int, score: float) -> Candidate:
        entry = self._entries[i]
        return Candidate(entry.exercise_id, entry.name, round(score, 3))

    def _close(self, key: str, tied: set[int]) -> list[Candidate]:
        tokens = frozenset(key.split())
        matcher = SequenceMatcher(autojunk=False)
        matcher.set_seq2(key)
        scored: list[tuple[float, int]] = [(1.0, i) for i in tied]
        floor = MIN_SCORE
        for i, keyed in enumerate(self._keyed):
            if i in tied:
                continue
            best = 0.0
            for k, k_tokens in zip(keyed.keys, keyed.tokens, strict=True):
                best = max(best, _token_score(tokens, k_tokens))
                matcher.set_seq1(k)
                # Cheap upper bounds first: most of a large catalog is rejected here.
                bar = max(best, floor)
                if matcher.real_quick_ratio() > bar and matcher.quick_ratio() > bar:
                    best = max(best, matcher.ratio())
            # Only an exact key is a sure match; anything else stays below 1.
            best = min(best, 0.99)
            if best >= floor:
                scored.append((best, i))
                if len(scored) >= TOP:
                    floor = max(floor, sorted(s for s, _ in scored)[-TOP])
        scored.sort(key=lambda s: (-s[0], self._entries[s[1]].name))
        return [self._candidate(i, s) for s, i in scored[:TOP]]


@lru_cache(maxsize=65536)
def _same_word(a: str, b: str) -> bool:
    if abs(len(a) - len(b)) > 2:
        return False
    return SequenceMatcher(None, a, b).ratio() >= _SAME_WORD


def _token_score(a: frozenset[str], b: frozenset[str]) -> float:
    """Dice overlap of the two word sets, where near-identical words count as shared."""
    if not a or not b:
        return 0.0
    shared = len(a & b)
    rest = b - a
    for word in a - b:
        for other in rest:
            if _same_word(word, other):
                shared += 1
                rest = rest - {other}
                break
    return 2 * shared / (len(a) + len(b))


def match(names: list[str], entries: list[Entry]) -> list[MatchResult]:
    """Match each written name against the catalog, keeping the input order."""
    return MatchIndex(entries).match_all(names)
