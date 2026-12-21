"""Score the four fields without treating unknown bylines as negatives."""

import json
from pathlib import Path
from eng_universe.extraction.v2.author_text import normalize_author_key as key
from eng_universe.extraction.v2.candidates import token_f1


def names(items):
    return set(filter(None, map(key, items)))


rows = json.loads(Path("results/predictions.json").read_text())
assert len({r["sha256"] for r in rows}) == len(rows)
for group, predicate in [
    ("all", lambda r: True),
    ("non-tech", lambda r: r.get("tech") is False),
    ("uncredited", lambda r: r["target"] == []),
    ("credited", lambda r: bool(r["target"])),
]:
    flags = []
    for r in rows:
        if not predicate(r) or r["target"] is None:
            continue
        assert r["body"] and r["title"]
        p = r["y"]
        passed = [
            token_f1(r["title"], p["title"]) >= 0.9,
            names(r["target"]) == names(p["authors"]),
            r["day"] == p["publishedAt"],
            token_f1(r["body"], p["bodyText"]) >= 0.9,
        ]
        flags.append(passed + [all(passed)])
    print(
        group,
        len(flags),
        dict(zip(["title", "author", "date", "body", "joint"], map(sum, zip(*flags)))),
    )
print("Unknown bylines excluded", sum(r["target"] is None for r in rows))
