import re
import unicodedata

_NON_WORD = re.compile(r"[^a-z0-9]+")


def normalise_name(name: str) -> str:
    """Lowercase, strip accents, turn punctuation into spaces, collapse spaces.

    "Tractions Lestées!" and "tractions lestees" normalise to the same string. The import
    matcher builds on this (singular forms, dropping parenthesised notes).
    """
    decomposed = unicodedata.normalize("NFKD", name.casefold())
    ascii_only = "".join(c for c in decomposed if not unicodedata.combining(c))
    return _NON_WORD.sub(" ", ascii_only).strip()
