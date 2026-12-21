"""Precompute and cache V2 semantic feature tensors for fast, reproducible training.

Reads `data/learned_extraction/v2_semantic/` (never touching `raw/`) and writes
compressed per-split feature caches + train-only feature normalizers to
`data/learned_extraction/v2_semantic/prepared/`.
"""

from __future__ import annotations

import argparse
import json
import time
from pathlib import Path
from typing import Any

import numpy as np

from eng_universe.extraction.v2.author_text import normalize_author_key
from eng_universe.extraction.v2.candidates import (
    build_page_context,
    extract_author_candidates,
    extract_body_features,
    extract_date_candidates,
    extract_title_candidates,
    token_f1,
)
from eng_universe.extraction.v2.html_tree import extract_blocks, parse_html
from eng_universe.extraction.v2.metadata import extract_metadata


def _fit_normalizer(matrices: list[np.ndarray]) -> dict[str, np.ndarray]:
    non_empty = [m for m in matrices if m.size > 0]
    if not non_empty:
        raise ValueError("Cannot fit normalizer on empty matrices")
    stacked = np.concatenate(non_empty, axis=0).astype(np.float64)
    mean = stacked.mean(axis=0).astype(np.float32)
    std = stacked.std(axis=0).astype(np.float32)
    std = np.where(std < 1e-5, 1.0, std).astype(np.float32)
    return {"mean": mean, "std": std}


def prepare_v2_dataset(
    dataset_dir: Path = Path("data/learned_extraction/v2_semantic"),
    output_dir: Path | None = None,
) -> dict[str, Any]:
    out_dir = output_dir or (dataset_dir / "prepared")
    out_dir.mkdir(parents=True, exist_ok=True)
    manifest = json.loads((dataset_dir / "manifest.json").read_text(encoding="utf-8"))

    t0 = time.perf_counter()
    train_body_blocks: list[np.ndarray] = []
    train_body_pages: list[np.ndarray] = []
    train_titles: list[np.ndarray] = []
    train_dates: list[np.ndarray] = []
    train_authors: list[np.ndarray] = []

    counts: dict[str, int] = {"train": 0, "validation": 0, "test": 0}
    oracle_stats: dict[str, dict[str, int]] = {
        s: {"pages": 0, "articles": 0, "title_pos": 0, "date_pos": 0, "author_full": 0}
        for s in ("train", "validation", "test")
    }

    for split in ("train", "validation", "test"):
        split_dir = out_dir / split
        split_dir.mkdir(parents=True, exist_ok=True)
        for stale in split_dir.glob("*.npz"):
            stale.unlink()

    for rec in manifest["pages"]:
        pid = rec["page_id"]
        split = rec["split"]
        lbl = json.loads((dataset_dir / "labels" / f"{pid}.json").read_text(encoding="utf-8"))
        html_rel = rec["html_path"]
        html_p = dataset_dir / html_rel
        if not html_p.exists():
            html_p = Path(html_rel)
        html = html_p.read_text(encoding="utf-8")
        url = lbl.get("url")

        root = parse_html(html)
        blocks = extract_blocks(root)
        meta = extract_metadata(root)
        pctx = build_page_context(root, blocks, meta, url=url)

        bi = extract_body_features(root, blocks, meta, url=url, page_ctx=pctx)
        ti = extract_title_candidates(root, blocks, meta, url=url, page_ctx=pctx)
        di = extract_date_candidates(root, blocks, meta, title_block_idx=None, url=url, page_ctx=pctx)
        ai = extract_author_candidates(
            root, blocks, meta, title_block_idx=None, date_block_indices=None, url=url, page_ctx=pctx
        )

        is_article = bool(lbl["is_article"])

        # Body targets: binary per atomic block + word counts for Dice/weighted BCE
        kept_ids = set(lbl["body_block_ids"]) if is_article else set()
        body_targets = np.asarray(
            [1.0 if b.block_id in kept_ids else 0.0 for b in blocks], dtype=np.float32
        )
        block_words = np.asarray([b.word_count for b in blocks], dtype=np.float32)

        # Title soft multi-positive targets over [C + 1] (last slot = [MISSING])
        c_t = len(ti.candidates)
        title_targets = np.zeros((c_t + 1,), dtype=np.float32)
        title_f1s = np.zeros((c_t,), dtype=np.float32)
        if not is_article or not lbl["title"]:
            title_targets[c_t] = 1.0
        else:
            gold_t = lbl["title"]
            for idx, cand in enumerate(ti.candidates):
                title_f1s[idx] = token_f1(gold_t, cand.text)
            best_f1 = float(title_f1s.max()) if c_t > 0 else 0.0
            pos_indices = [
                i for i, f1 in enumerate(title_f1s) if f1 >= max(0.95, best_f1 - 1e-4) and f1 >= 0.90
            ]
            if pos_indices:
                for i in pos_indices:
                    title_targets[i] = 1.0 / len(pos_indices)
                oracle_stats[split]["title_pos"] += 1
            else:
                title_targets[c_t] = 1.0

        # Date target index over [C + 1] (last slot = [MISSING])
        c_d = len(di.candidates)
        if not is_article or not lbl["published_at"]:
            date_target = c_d
        else:
            gold_d = lbl["published_at"]
            matches = [i for i, cand in enumerate(di.candidates) if cand.iso == gold_d]
            if matches:
                date_target = matches[0]
                oracle_stats[split]["date_pos"] += 1
            else:
                date_target = c_d

        # Author binary targets over [C] + page-level has_authors
        c_a = len(ai.candidates)
        gold_author_keys = {
            normalize_author_key(a) for a in lbl["authors"] if normalize_author_key(a)
        } if is_article else set()
        author_targets = np.asarray(
            [1.0 if cand.norm_key in gold_author_keys else 0.0 for cand in ai.candidates],
            dtype=np.float32,
        )
        has_authors = 1.0 if len(gold_author_keys) > 0 else 0.0
        if gold_author_keys:
            found_keys = {
                cand.norm_key for cand, t in zip(ai.candidates, author_targets) if t > 0.5
            }
            if found_keys == gold_author_keys:
                oracle_stats[split]["author_full"] += 1

        oracle_stats[split]["pages"] += 1
        if is_article:
            oracle_stats[split]["articles"] += 1

        if split == "train":
            train_body_blocks.append(bi.block_features)
            train_body_pages.append(bi.page_features[None, :])
            train_titles.append(ti.features)
            train_dates.append(di.features)
            train_authors.append(ai.features)

        np.savez_compressed(
            out_dir / split / f"{pid}.npz",
            page_id=np.asarray(pid),
            website=np.asarray(lbl["website"]),
            split=np.asarray(split),
            is_article=np.asarray(int(is_article), dtype=np.int64),
            best_heading_idx=np.asarray(
                -1 if pctx.best_heading_idx is None else int(pctx.best_heading_idx),
                dtype=np.int64,
            ),
            # Body
            body_block_features=bi.block_features.astype(np.float32),
            body_block_tokens=bi.block_text_tokens.astype(np.int32),
            body_page_features=bi.page_features.astype(np.float32),
            body_targets=body_targets,
            block_words=block_words,
            # Title
            title_features=ti.features.astype(np.float32),
            title_tokens=ti.text_tokens.astype(np.int32),
            title_targets=title_targets,
            title_f1s=title_f1s,
            title_cand_meta_json=np.asarray(
                json.dumps(
                    [
                        [c.text, -1 if c.block_idx is None else int(c.block_idx)]
                        for c in ti.candidates
                    ]
                )
            ),
            # Date
            date_features=di.features.astype(np.float32),
            date_tokens=di.context_tokens.astype(np.int32),
            date_target=np.asarray(date_target, dtype=np.int64),
            date_cand_meta_json=np.asarray(
                json.dumps([list(c.block_indices) for c in di.candidates])
            ),
            # Author
            author_features=ai.features.astype(np.float32),
            author_name_tokens=ai.name_tokens.astype(np.int32),
            author_context_tokens=ai.context_tokens.astype(np.int32),
            author_targets=author_targets,
            has_authors=np.asarray(has_authors, dtype=np.float32),
            gold_author_count=np.asarray(len(gold_author_keys), dtype=np.int64),
            author_cand_meta_json=np.asarray(
                json.dumps(
                    [
                        [c.name, c.norm_key, list(c.block_indices), bool(c.seen_visible), bool(c.seen_in_meta)]
                        for c in ai.candidates
                    ]
                )
            ),
        )
        counts[split] += 1

    normalizers = {
        "body_block": _fit_normalizer(train_body_blocks),
        "body_page": _fit_normalizer(train_body_pages),
        "title": _fit_normalizer(train_titles),
        "date": _fit_normalizer(train_dates),
        "author": _fit_normalizer(train_authors),
    }
    norm_arrays: dict[str, np.ndarray] = {}
    for k, stats in normalizers.items():
        norm_arrays[f"{k}.mean"] = stats["mean"]
        norm_arrays[f"{k}.std"] = stats["std"]
    np.savez_compressed(out_dir / "normalizers.npz", **norm_arrays)

    meta_out = {
        "elapsed_seconds": round(time.perf_counter() - t0, 2),
        "counts": counts,
        "dims": {k: int(v["mean"].shape[0]) for k, v in normalizers.items()},
        "oracle_stats": oracle_stats,
    }
    (out_dir / "prepare_summary.json").write_text(
        json.dumps(meta_out, indent=2, sort_keys=True) + "\n", encoding="utf-8"
    )
    return meta_out


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument(
        "--dataset-dir", type=Path, default=Path("data/learned_extraction/v2_semantic")
    )
    parser.add_argument("--output-dir", type=Path, default=None)
    args = parser.parse_args()
    summary = prepare_v2_dataset(args.dataset_dir, args.output_dir)
    print(json.dumps(summary, indent=2))
