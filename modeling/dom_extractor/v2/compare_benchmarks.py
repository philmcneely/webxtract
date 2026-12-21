"""Apples-to-apples benchmark comparison on the clean V2 semantic `test` split.

Evaluates V2 Hybrid against V1 (`@eng-universe/dom-extractor` v0.5.0),
Trafilatura, Readability, Extractus, and Newspaper4k on the exact same
150 held-out test articles across 31 unseen websites. Every baseline's
raw `date` and `byline` strings are parsed with the same canonical V2
parsers (`parse_date_string` and `parse_author_names`) so comparisons
measure true extraction accuracy rather than formatting quirks.
"""

from __future__ import annotations

import argparse
import json
import statistics
import time
from collections import defaultdict
from pathlib import Path
from typing import Any

from eng_universe.extraction.v2.author_text import normalize_author_key, parse_author_names
from eng_universe.extraction.v2.candidates import token_f1
from eng_universe.extraction.v2.dates import parse_date_string
from eng_universe.extraction.v2.runtime import V2Extractor


def _score_author_set(gold: list[str], pred: list[str]) -> tuple[bool, float]:
    gk = {normalize_author_key(a) for a in gold if normalize_author_key(a)}
    pk = {normalize_author_key(a) for a in pred if normalize_author_key(a)}
    if not gk and not pk:
        return True, 1.0
    if not gk or not pk:
        return False, 0.0
    inter = len(gk & pk)
    f1 = (2.0 * inter) / (len(gk) + len(pk))
    return (gk == pk), f1


def _canonical_date(raw: str | None) -> str | None:
    if not raw or not isinstance(raw, str):
        return None
    s = raw.strip()
    if not s:
        return None
    parsed = parse_date_string(s)
    return parsed.iso if parsed is not None else None


def _canonical_authors(raw: str | list[str] | None) -> list[str]:
    if not raw:
        return []
    if isinstance(raw, list):
        out: list[str] = []
        for item in raw:
            out.extend(parse_author_names(str(item)))
        return out
    return parse_author_names(str(raw))


def _evaluate_predictions(
    gold_pages: dict[str, dict[str, Any]],
    preds_by_id: dict[str, dict[str, Any]],
) -> dict[str, Any]:
    n = 0
    t_exact = t_90 = d_exact = a_exact = a_90 = b_90 = all_ok = 0
    t_f1s: list[float] = []
    a_f1s: list[float] = []
    b_f1s: list[float] = []
    latencies: list[float] = []
    site_acc: dict[str, dict[str, list[float]]] = defaultdict(lambda: defaultdict(list))

    for pid, g in gold_pages.items():
        if not g["is_article"]:
            continue
        p = preds_by_id.get(pid)
        if p is None:
            continue
        n += 1
        site = g["website"]
        if p.get("latency_ms") is not None:
            latencies.append(float(p["latency_ms"]))

        # Title
        tf1 = token_f1(g["title"], p.get("title"))
        te = int(tf1 >= 0.999)
        t9 = int(tf1 >= 0.90)
        t_exact += te
        t_90 += t9
        t_f1s.append(tf1)

        # Date
        pd = p.get("published_at")
        de = int(pd == g["published_at"])
        d_exact += de

        # Authors
        pa = p.get("authors") or []
        ae_b, af1 = _score_author_set(g["authors"], pa)
        ae = int(ae_b)
        a9 = int(ae_b or af1 >= 0.90)
        a_exact += ae
        a_90 += a9
        a_f1s.append(af1)

        # Body
        bf1 = token_f1(g["body_text"], p.get("body_text"))
        b9 = int(bf1 >= 0.90)
        b_90 += b9
        b_f1s.append(bf1)

        ok_all = int(t9 and de and a9 and b9)
        all_ok += ok_all

        site_acc[site]["title_90"].append(float(t9))
        site_acc[site]["date_exact"].append(float(de))
        site_acc[site]["authors_exact"].append(float(ae))
        site_acc[site]["body_90"].append(float(b9))
        site_acc[site]["body_f1"].append(bf1)

    def pct(c: int) -> float:
        return round(100.0 * c / max(1, n), 2)

    def mean_pct(xs: list[float]) -> float:
        return round(100.0 * (sum(xs) / max(1, len(xs))), 2)

    def macro(key: str) -> float:
        vals = [sum(m[key]) / len(m[key]) for m in site_acc.values() if m[key]]
        return round(100.0 * (sum(vals) / max(1, len(vals))), 2)

    return {
        "articles": n,
        "websites": len(site_acc),
        "title_90": pct(t_90),
        "title_mean_f1": mean_pct(t_f1s),
        "date_exact": pct(d_exact),
        "authors_exact": pct(a_exact),
        "authors_mean_f1": mean_pct(a_f1s),
        "body_90": pct(b_90),
        "body_mean_f1": mean_pct(b_f1s),
        "all_fields_ok": pct(all_ok),
        "site_macro": {
            "title_90": macro("title_90"),
            "date_exact": macro("date_exact"),
            "authors_exact": macro("authors_exact"),
            "body_90": macro("body_90"),
            "body_mean_f1": macro("body_f1"),
        },
        "median_latency_ms": round(statistics.median(latencies), 2) if latencies else None,
    }


def main() -> None:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument(
        "--bundle",
        type=Path,
        default=Path("data/learned_extraction/v2_semantic/models/v2_run6_hybrid.npz"),
    )
    parser.add_argument(
        "--dataset-dir",
        type=Path,
        default=Path("data/learned_extraction/v2_semantic"),
    )
    parser.add_argument(
        "--local-bench-dir",
        type=Path,
        default=Path("benchmarks/article-extractors/.local"),
    )
    parser.add_argument("--output", type=Path, default=None)
    args = parser.parse_args()

    manifest = json.loads((args.dataset_dir / "manifest.json").read_text(encoding="utf-8"))
    gold_pages: dict[str, dict[str, Any]] = {}
    html_by_id: dict[str, tuple[str, str | None]] = {}
    for rec in manifest["pages"]:
        if rec["split"] != "test":
            continue
        lbl = json.loads((args.dataset_dir / rec["label_path"]).read_text(encoding="utf-8"))
        gold_pages[rec["page_id"]] = lbl
        html_by_id[rec["page_id"]] = (
            (args.dataset_dir / rec["html_path"]).read_text(encoding="utf-8", errors="replace"),
            lbl.get("url"),
        )

    # Run V2 extractor
    extractor = V2Extractor(args.bundle)
    v2_preds: dict[str, dict[str, Any]] = {}
    for pid, (html, url) in html_by_id.items():
        t0 = time.perf_counter()
        res = extractor.extract(html, url=url)
        dt_ms = (time.perf_counter() - t0) * 1000.0
        v2_preds[pid] = {
            "title": res.title,
            "published_at": res.published_at,
            "authors": res.authors,
            "body_text": res.body_text,
            "latency_ms": dt_ms,
        }

    report: dict[str, Any] = {
        "bundle_path": str(args.bundle),
        "bundle_bytes": args.bundle.stat().st_size,
        "extractors": {
            "v2-semantic-hybrid (Python)": _evaluate_predictions(gold_pages, v2_preds),
        },
    }

    baselines = [
        ("v1-dom-extractor (JS v0.5.0)", "dom-extractor.json"),
        ("trafilatura", "trafilatura.json"),
        ("readability", "readability.json"),
        ("extractus", "extractus.json"),
        ("newspaper4k", "newspaper.json"),
    ]
    for label, fname in baselines:
        path = args.local_bench_dir / fname
        if not path.exists():
            continue
        raw = json.loads(path.read_text(encoding="utf-8"))
        preds: dict[str, dict[str, Any]] = {}
        for row in raw["results"]:
            pid = row["pageId"]
            f = row.get("fields") or {}
            preds[pid] = {
                "title": f.get("title"),
                "published_at": _canonical_date(f.get("date")),
                "authors": _canonical_authors(f.get("byline")),
                "body_text": f.get("body"),
                "latency_ms": row.get("latencyMs"),
            }
        report["extractors"][label] = _evaluate_predictions(gold_pages, preds)

    out_text = json.dumps(report, indent=2)
    print(out_text)
    if args.output is not None:
        args.output.parent.mkdir(parents=True, exist_ok=True)
        args.output.write_text(out_text + "\n", encoding="utf-8")


if __name__ == "__main__":
    main()
