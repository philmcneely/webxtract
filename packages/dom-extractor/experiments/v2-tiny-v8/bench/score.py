"""Evaluate complete outputs in locked manifest order. No field-based exclusions."""

import json, re, sys, statistics, random, hashlib
from pathlib import Path
from eng_universe.extraction.v2.author_text import normalize_author_key
from eng_universe.extraction.v2.candidates import token_f1
from eng_universe.extraction.v2.dates import parse_date_string


def authors(value):
    result = set()
    for v in value if isinstance(value, list) else [value or ""]:
        for piece in re.split(r"\s*(?:;|,|\||\s+and\s+|\s+&\s+)\s*", v, flags=re.I):
            name = normalize_author_key(re.sub(r"^\s*by\s+", "", piece, flags=re.I))
            if name:
                result.add(name)
    return result


def day(s):
    if not s or s == "NaT":
        return None
    s = str(s).strip()
    if re.match(r"^\d{4}-\d\d-\d\d", s):
        return s[:10]
    a = parse_date_string(s)
    return a.iso if a else s


def score(r, y):
    t = token_f1(r["title"], y.get("title"))
    b = token_f1(r["body"], y.get("body"))
    flags = [
        t >= 0.90,
        authors(r["author"]) == authors(y.get("author")),
        day(r["date"]) == day(y.get("date")),
        b >= 0.90,
    ]
    if y.get("error") or y.get("rejected"):
        flags = [False] * 4
    return flags + [all(flags), b]


def main():
    root = Path(sys.argv[1])
    d = Path("results")
    raw = (root / "blind.json").read_bytes()
    assert hashlib.sha256(raw).hexdigest() == (d / "blind.sha").read_text().strip()
    rows = json.loads(raw)
    assert len(rows) == len(set(r["site"] for r in rows)) == 500
    groups = {
        "all": lambda r: True,
        "blank": lambda r: not r["author"],
        "credited": lambda r: bool(r["author"]),
        "date_known": lambda r: bool(day(r["date"])),
    }
    for s in ["andy", "wc-test", "wc-dev"]:
        groups[s] = lambda r, s=s: r["src"] == s
    report = {}
    pairs = {}
    for name in sys.argv[2:]:
        preds = json.loads((d / (name + ".json")).read_bytes())
        assert [r["id"] for r in preds] == [r["id"] for r in rows]
        scores = [score(r, y) for r, y in zip(rows, preds)]
        pairs[name] = scores
        summary = dict(
            errors=sum("error" in y for y in preds),
            reject=sum(bool(y.get("rejected")) for y in preds),
            median=statistics.median(y["ms"] for y in preds),
        )
        for k, p in groups.items():
            data = [a for r, a in zip(rows, scores) if p(r)]
            summary[k] = dict(
                n=len(data),
                hits=[sum(x) for x in list(zip(*data))[:5]],
                mean_body=statistics.mean(a[5] for a in data),
            )
        report[name] = summary
        print(
            name,
            summary["all"]["hits"],
            round(summary["all"]["mean_body"], 4),
            summary["blank"]["hits"],
            summary["errors"],
            summary["reject"],
            round(summary["median"], 2),
        )
    (d / "metrics.json").write_text(json.dumps(report, indent=2))
    (d / "flags.json").write_text(json.dumps(pairs))
    rng = random.Random(82)
    for other in ("v7", "readability"):
        if other not in pairs or "v8" not in pairs:
            continue
        for j in (1, 3, 4):
            dif = [v[j] - w[j] for v, w in zip(pairs["v8"], pairs[other])]
            samples = sorted(sum(rng.choices(dif, k=len(dif))) / 5 for _ in range(5000))
            print(
                "v8 vs",
                other,
                j,
                dif.count(1),
                dif.count(-1),
                samples[125],
                samples[4874],
            )


if __name__ == "__main__":
    main()
