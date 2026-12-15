"""The Rulesets a Competition can be held under (issue #39).

The Rulesets themselves (each federation's Competition Lifts and their criteria) live in
``shared/rulesets/rulesets.json``, which the phone bundles. The server only needs to know which
federations exist, to validate a Competition's ``ruleset``; a test keeps this list in step with
the file.
"""

RULESETS: tuple[str, ...] = ("final_rep", "fnsl")
