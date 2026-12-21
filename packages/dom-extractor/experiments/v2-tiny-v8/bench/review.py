"""Generate a local text-only reviewer. Never serve or render external page scripts."""

import sys, json
from pathlib import Path
from eng_universe.extraction.v2.candidates import _alnum_tokens
from collections import Counter

d = Path("results")


def load(k):
    return json.loads((d / (k + ".json")).read_bytes())


pages = json.loads((Path(sys.argv[1]) / "blind.json").read_bytes())
evidence = load("evidence")
flags = load("flags")
engines = {k: load(k) for k in ["v8", "v7", "readability"]}
out = []
for i, r in enumerate(pages):
    row = {
        k: r[k] for k in ("id", "site", "url", "author", "body", "title", "date", "src")
    }
    row["evidence"] = evidence[i]
    for k, preds in engines.items():
        p = preds[i]
        assert p["id"] == row["id"]
        ref, got = [Counter(_alnum_tokens(t or "")) for t in (r["body"], p.get("body"))]
        match = sum((ref & got).values())
        row[k] = dict(
            p,
            flags=flags[k][i],
            precision=match / max(1, sum(got.values())),
            recall=match / max(1, sum(ref.values())),
        )
    out.append(row)
raw = json.dumps(out, ensure_ascii=False, separators=(",", ":")).replace("<", r"\u003c")
template = Path("bench/template.html").read_text()
(d / "Webxtract-v8-Review.html").write_text(template.replace("@@DATA@@", raw))
