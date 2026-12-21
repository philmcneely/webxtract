"""Run inside the parent project's Python environment with the project's imports available."""
import json
import sys
from collections import Counter
from eng_universe.extraction.v2.author_text import normalize_author_key, parse_author_names

def keys(names):
    return {normalize_author_key(a) for a in names if normalize_author_key(a)}

scores = Counter()
seen = Counter()
for line in sys.stdin:
    row = json.loads(line)
    model = row["model"]
    names = row.get("authors") or []
    if isinstance(names, str):
        names = parse_author_names(names)
    correct = "error" not in row and keys(names) == keys(row["expected"])
    for group in ("all", "credited" if row["expected"] else "uncredited"):
        seen[model, group] += 1
        scores[model, group] += int(correct)
for pair, n in sorted(seen.items()):
    assert n == {"all": 61, "credited": 42, "uncredited": 19}[pair[1]]
    print(*pair, scores[pair], "/", n)
if not seen:
    raise ValueError("no predictions")
