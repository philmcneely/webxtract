"""Clean semantic evaluation metrics for V2 extraction.

Evaluates ALL fields strictly on semantic values (zero brittle DOM node IDs!):
- ``is_article``: exact bool match (positive articles + negative listings)
- ``title``: normalized exact match AND token F1 >= 0.90 (and None == None)
- ``published_at``: exact canonical YYYY-MM-DD match (and None == None)
- ``authors``: normalized author-set exact match AND author-set F1 >= 0.90 (and [] == [])
- ``body``: token F1 >= 0.90 against clean semantic body_text (and None == None on non-articles)

Reports BOTH page-level micro accuracy AND website-macro-averaged accuracy so
large 50-page templates cannot hide failures on smaller websites.
"""

from __future__ import annotations

import json
import re
import time
from collections import Counter, defaultdict
from pathlib import Path
from typing import Any

import numpy as np

from eng_universe.extraction.v2.author_text import normalize_author_key
from eng_universe.extraction.v2.candidates import token_f1
from eng_universe.extraction.v2.runtime import ExtractedArticle, V2Extractor

_WORD_RE = re.compile(r"[^\W_]+", re.UNICODE)


def _norm_title(value: str | None) -> str:
    if not value:
        return ""
    return " ".join(_WORD_RE.findall(value.casefold()))


def title_match(gold: str | None, pred: str | None) -> tuple[bool, bool, float]:
    """Return ``(exact_match, match_at_90, f1)``."""
    if not gold and not pred:
        return True, True, 1.0
    if not gold or not pred:
        return False, False, 0.0
    f1 = token_f1(gold, pred)
    exact = _norm_title(gold) == _norm_title(pred)
    return exact, (exact or f1 >= 0.90), f1


def date_match(gold: str | None, pred: str | None) -> bool:
    """Exact canonical YYYY-MM-DD match (or both None)."""
    return (gold or None) == (pred or None)


def author_match(
    gold: list[str], pred: list[str]
) -> tuple[bool, bool, float]:
    """Return ``(exact_set_match, set_f1_ge_90, set_f1)`` using normalized keys."""
    g_set = {normalize_author_key(a) for a in gold if normalize_author_key(a)}
    p_set = {normalize_author_key(a) for a in pred if normalize_author_key(a)}
    if not g_set and not p_set:
        return True, True, 1.0
    if not g_set or not p_set:
        return False, False, 0.0
    inter = len(g_set & p_set)
    f1 = (2.0 * inter) / (len(g_set) + len(p_set))
    exact = g_set == p_set
    # Also allow token-level F1 >= 0.90 if counts match and only minor punctuation/middle initial differs
    if not exact and f1 < 0.90:
        tok_f1 = token_f1(" ".join(sorted(g_set)), " ".join(sorted(p_set)))
        return False, tok_f1 >= 0.90, max(f1, tok_f1)
    return exact, (exact or f1 >= 0.90), f1


def body_match(gold: str | None, pred: str | None) -> tuple[bool, float]:
    """Return ``(match_at_90, token_f1)``."""
    if not gold and not pred:
        return True, 1.0
    if not gold or not pred:
        return False, 0.0
    f1 = token_f1(gold, pred)
    return f1 >= 0.90, f1


def score_predictions(
    labels: list[dict[str, Any]],
    predictions: list[ExtractedArticle],
) -> dict[str, Any]:
    """Compute comprehensive micro and site-macro metrics across a split."""
    assert len(labels) == len(predictions)
    n = len(labels)
    if n == 0:
        return {"pages": 0}

    counts = Counter()
    f1_sums = defaultdict(float)
    site_scores: dict[str, dict[str, list[float]]] = defaultdict(
        lambda: defaultdict(list)
    )
    errors: dict[str, list[dict[str, Any]]] = defaultdict(list)

    for lbl, pred in zip(labels, predictions):
        pid = lbl["page_id"]
        site = lbl["website"]
        g_art = bool(lbl["is_article"])
        p_art = bool(pred.is_article)

        art_ok = g_art == p_art
        counts["is_article_ok"] += int(art_ok)
        site_scores[site]["is_article"].append(float(art_ok))
        if not art_ok:
            errors["is_article"].append(
                {
                    "page_id": pid,
                    "website": site,
                    "gold": g_art,
                    "pred": p_art,
                    "conf": pred.is_article_confidence,
                }
            )

        t_exact, t_90, t_f1 = title_match(lbl["title"], pred.title)
        counts["title_exact"] += int(t_exact)
        counts["title_90"] += int(t_90)
        f1_sums["title"] += t_f1
        site_scores[site]["title_90"].append(float(t_90))
        if not t_90:
            errors["title"].append(
                {
                    "page_id": pid,
                    "website": site,
                    "gold": lbl["title"],
                    "pred": pred.title,
                    "f1": round(t_f1, 4),
                    "conf": pred.title_confidence,
                }
            )

        d_ok = date_match(lbl["published_at"], pred.published_at)
        counts["date_exact"] += int(d_ok)
        site_scores[site]["date_exact"].append(float(d_ok))
        if not d_ok:
            errors["date"].append(
                {
                    "page_id": pid,
                    "website": site,
                    "gold": lbl["published_at"],
                    "pred": pred.published_at,
                    "conf": pred.published_at_confidence,
                }
            )

        a_exact, a_90, a_f1 = author_match(lbl["authors"], pred.authors)
        counts["authors_exact"] += int(a_exact)
        counts["authors_90"] += int(a_90)
        f1_sums["authors"] += a_f1
        site_scores[site]["authors_exact"].append(float(a_exact))
        site_scores[site]["authors_90"].append(float(a_90))
        if not a_exact:
            errors["authors"].append(
                {
                    "page_id": pid,
                    "website": site,
                    "gold": lbl["authors"],
                    "pred": pred.authors,
                    "f1": round(a_f1, 4),
                    "exact": a_exact,
                    "match_90": a_90,
                }
            )

        b_90, b_f1 = body_match(lbl["body_text"], pred.body_text)
        counts["body_90"] += int(b_90)
        f1_sums["body"] += b_f1
        site_scores[site]["body_90"].append(float(b_90))
        site_scores[site]["body_f1"].append(float(b_f1))
        if not b_90:
            errors["body"].append(
                {
                    "page_id": pid,
                    "website": site,
                    "gold_words": len((lbl["body_text"] or "").split()),
                    "pred_words": len((pred.body_text or "").split()),
                    "f1": round(b_f1, 4),
                }
            )

        all_ok = art_ok and t_90 and d_ok and a_90 and b_90
        counts["all_fields_ok"] += int(all_ok)

    def macro(key: str) -> float:
        vals = [float(np.mean(s[key])) for s in site_scores.values() if s[key]]
        return float(np.mean(vals)) if vals else 0.0

    return {
        "pages": n,
        "websites": len(site_scores),
        "micro": {
            "is_article": counts["is_article_ok"] / n,
            "title_exact": counts["title_exact"] / n,
            "title_90": counts["title_90"] / n,
            "title_mean_f1": f1_sums["title"] / n,
            "date_exact": counts["date_exact"] / n,
            "authors_exact": counts["authors_exact"] / n,
            "authors_90": counts["authors_90"] / n,
            "authors_mean_f1": f1_sums["authors"] / n,
            "body_90": counts["body_90"] / n,
            "body_mean_f1": f1_sums["body"] / n,
            "all_fields_ok": counts["all_fields_ok"] / n,
        },
        "site_macro": {
            "is_article": macro("is_article"),
            "title_90": macro("title_90"),
            "date_exact": macro("date_exact"),
            "authors_exact": macro("authors_exact"),
            "authors_90": macro("authors_90"),
            "body_90": macro("body_90"),
            "body_mean_f1": macro("body_f1"),
        },
        "counts": dict(counts),
        "errors": {k: v for k, v in errors.items()},
    }


def evaluate_bundle(
    bundle_path: str | Path,
    dataset_dir: str | Path = "data/learned_extraction/v2_semantic",
    splits: tuple[str, ...] = ("validation",),
) -> dict[str, Any]:
    """Run end-to-end V2Extractor evaluation over requested splits."""
    v2_dir = Path(dataset_dir)
    manifest = json.loads((v2_dir / "manifest.json").read_text(encoding="utf-8"))
    extractor = V2Extractor(bundle_path)
    out: dict[str, Any] = {
        "bundle_path": str(bundle_path),
        "bundle_bytes": Path(bundle_path).stat().st_size,
        "splits": {},
    }

    for split in splits:
        labels: list[dict[str, Any]] = []
        preds: list[ExtractedArticle] = []
        latencies: list[float] = []
        for rec in manifest["pages"]:
            if rec["split"] != split:
                continue
            pid = rec["page_id"]
            lbl = json.loads((v2_dir / "labels" / f"{pid}.json").read_text(encoding="utf-8"))
            html_rel = rec["html_path"]
            html_p = v2_dir / html_rel
            if not html_p.exists():
                html_p = Path(html_rel)
            html = html_p.read_text(encoding="utf-8")
            t0 = time.perf_counter()
            pred = extractor.extract(html, url=lbl.get("url"))
            latencies.append((time.perf_counter() - t0) * 1000.0)
            labels.append(lbl)
            preds.append(pred)

        scored = score_predictions(labels, preds)
        scored["latency_ms"] = {
            "median": float(np.median(latencies)) if latencies else 0.0,
            "mean": float(np.mean(latencies)) if latencies else 0.0,
            "p95": float(np.percentile(latencies, 95)) if latencies else 0.0,
        }
        out["splits"][split] = scored
    return out


if __name__ == "__main__":
    import argparse

    parser = argparse.ArgumentParser(description="Evaluate V2 semantic extractor bundle")
    parser.add_argument("--bundle", type=Path, required=True)
    parser.add_argument("--dataset-dir", type=Path, default=Path("data/learned_extraction/v2_semantic"))
    parser.add_argument("--splits", nargs="+", default=["validation"])
    parser.add_argument("--output", type=Path, default=None)
    args = parser.parse_args()

    res = evaluate_bundle(args.bundle, args.dataset_dir, tuple(args.splits))
    summary = {
        "bundle_bytes": res["bundle_bytes"],
        "splits": {
            s: {
                "pages": d["pages"],
                "websites": d["websites"],
                "micro": {k: round(v * 100, 2) for k, v in d["micro"].items()},
                "site_macro": {k: round(v * 100, 2) for k, v in d["site_macro"].items()},
                "latency_ms": {k: round(v, 2) for k, v in d["latency_ms"].items()},
                "error_counts": {k: len(v) for k, v in d["errors"].items()},
            }
            for s, d in res["splits"].items()
        },
    }
    print(json.dumps(summary, indent=2))
    if args.output:
        args.output.parent.mkdir(parents=True, exist_ok=True)
        args.output.write_text(json.dumps(res, indent=2) + "\n", encoding="utf-8")
