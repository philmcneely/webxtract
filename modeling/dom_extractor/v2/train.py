"""Reproducible from-scratch training for V2 semantic models (Stage-1 -> Stage-2).

Architecture & leakage-free training discipline:
1. Stage 1 trains `BodyBlockModel`, `TitleCandidateModel`, and `DateCandidateModel`
   strictly on `train` with site-balanced weighting (`1 / site_count^alpha`),
   supporting K-seed ensembling (`< 2 MB` total fp16 bundle).
2. Computes 4-fold site-grouped Out-of-Fold (OOF) Stage-1 `Body + Title`
   predictions on `train` (and trained Stage-1 predictions on `validation`) to
   derive 7 Stage-1 cross-task features for `AuthorCandidateModel` with ZERO
   train/inference skew and ZERO validation/test leakage.
3. Stage 2 trains `AuthorCandidateClassifier` (K-seed ensemble) with synthetic
   `<head>`-only CMS-editor decoys and secondary-role-card decoys, selecting
   checkpoints and thresholds strictly on `validation`.
"""

from __future__ import annotations

import argparse
import copy
import json
import math
import random
import time
from collections import Counter, defaultdict
from dataclasses import dataclass, field
from pathlib import Path
from typing import Any, Sequence

import numpy as np
import torch
from torch.nn import functional as F

from eng_universe.extraction.v2.candidates import (
    AUTHOR_FEATURE_DIM,
    AuthorCandidate,
    attach_stage1_author_features,
)
from eng_universe.extraction.v2.gbdt import (
    build_author_pass2_features,
    build_body_pass2_features,
    build_body_window_features,
    build_candidate_rel_features,
    pack_hist_gbdt,
    predict_gbdt_probs,
)
from eng_universe.extraction.v2.models import (
    AuthorCandidateClassifier,
    AuthorModelConfig,
    BodyBlockModel,
    BodyModelConfig,
    CandidateRankerConfig,
    CandidateSetRanker,
    count_parameters,
    export_bundle_npz,
)


@dataclass
class CachedPage:
    page_id: str
    website: str
    is_article: int
    best_heading_idx: int | None
    body_block_features: np.ndarray
    body_block_tokens: np.ndarray
    body_page_features: np.ndarray
    body_targets: np.ndarray
    block_words: np.ndarray
    title_features: np.ndarray
    title_tokens: np.ndarray
    title_targets: np.ndarray
    title_f1s: np.ndarray
    title_cand_meta: list[tuple[str, int | None]]
    date_features: np.ndarray
    date_tokens: np.ndarray
    date_target: int
    date_cand_blocks: list[tuple[int, ...]]
    author_raw_features: np.ndarray
    author_features: np.ndarray
    author_name_tokens: np.ndarray
    author_context_tokens: np.ndarray
    author_targets: np.ndarray
    author_cands: list[AuthorCandidate]
    has_authors: float
    gold_author_count: int
    sample_weight: float = 1.0


def _norm(arr: np.ndarray, mean: np.ndarray, std: np.ndarray, clip: float = 8.0) -> np.ndarray:
    if arr.size == 0:
        return arr.astype(np.float32)
    return np.clip((arr.astype(np.float32) - mean) / std, -clip, clip)


def load_normalizers(prepared_dir: Path) -> dict[str, dict[str, np.ndarray]]:
    out: dict[str, dict[str, np.ndarray]] = defaultdict(dict)
    with np.load(prepared_dir / "normalizers.npz", allow_pickle=False) as d:
        for k in d.files:
            name, stat = k.split(".", 1)
            out[name][stat] = d[k].astype(np.float32)
    return dict(out)


def load_cached_split(
    prepared_dir: Path,
    split: str,
    normalizers: dict[str, dict[str, np.ndarray]],
    *,
    site_weight_alpha: float = 0.75,
) -> list[CachedPage]:
    paths = sorted((prepared_dir / split).glob("*.npz"))
    pages: list[CachedPage] = []
    for p in paths:
        with np.load(p, allow_pickle=False) as d:
            bhi_raw = int(d["best_heading_idx"]) if "best_heading_idx" in d.files else -1
            t_meta_raw = json.loads(str(d["title_cand_meta_json"])) if "title_cand_meta_json" in d.files else []
            t_meta = [(str(row[0]), None if int(row[1]) < 0 else int(row[1])) for row in t_meta_raw]
            d_meta_raw = json.loads(str(d["date_cand_meta_json"])) if "date_cand_meta_json" in d.files else []
            d_meta = [tuple(int(x) for x in row) for row in d_meta_raw]
            a_meta_raw = json.loads(str(d["author_cand_meta_json"])) if "author_cand_meta_json" in d.files else []
            a_cands = [
                AuthorCandidate(
                    name=str(row[0]),
                    norm_key=str(row[1]),
                    block_indices=tuple(int(x) for x in row[2]),
                    seen_visible=bool(row[3]),
                    seen_in_meta=bool(row[4]),
                )
                for row in a_meta_raw
            ]
            raw_af = d["author_features"].astype(np.float32)
            pages.append(
                CachedPage(
                    page_id=str(d["page_id"]),
                    website=str(d["website"]),
                    is_article=int(d["is_article"]),
                    best_heading_idx=None if bhi_raw < 0 else bhi_raw,
                    body_block_features=_norm(
                        d["body_block_features"],
                        normalizers["body_block"]["mean"],
                        normalizers["body_block"]["std"],
                    ),
                    body_block_tokens=d["body_block_tokens"].astype(np.int64),
                    body_page_features=_norm(
                        d["body_page_features"],
                        normalizers["body_page"]["mean"],
                        normalizers["body_page"]["std"],
                    ),
                    body_targets=d["body_targets"].astype(np.float32),
                    block_words=d["block_words"].astype(np.float32),
                    title_features=_norm(
                        d["title_features"],
                        normalizers["title"]["mean"],
                        normalizers["title"]["std"],
                    ),
                    title_tokens=d["title_tokens"].astype(np.int64),
                    title_targets=d["title_targets"].astype(np.float32),
                    title_f1s=d["title_f1s"].astype(np.float32),
                    title_cand_meta=t_meta,
                    date_features=_norm(
                        d["date_features"],
                        normalizers["date"]["mean"],
                        normalizers["date"]["std"],
                    ),
                    date_tokens=d["date_tokens"].astype(np.int64),
                    date_target=int(d["date_target"]),
                    date_cand_blocks=d_meta,
                    author_raw_features=raw_af,
                    author_features=_norm(
                        raw_af,
                        normalizers["author"]["mean"],
                        normalizers["author"]["std"],
                    ),
                    author_name_tokens=d["author_name_tokens"].astype(np.int64),
                    author_context_tokens=d["author_context_tokens"].astype(np.int64),
                    author_targets=d["author_targets"].astype(np.float32),
                    author_cands=a_cands,
                    has_authors=float(d["has_authors"]),
                    gold_author_count=int(d["gold_author_count"]),
                )
            )
    site_counts = Counter(p.website for p in pages)
    raw_weights = [1.0 / (site_counts[p.website] ** site_weight_alpha) for p in pages]
    mean_w = float(np.mean(raw_weights)) if raw_weights else 1.0
    for p, w in zip(pages, raw_weights):
        p.sample_weight = w / mean_w
    return pages


def _set_seed(seed: int) -> None:
    random.seed(seed)
    np.random.seed(seed)
    torch.manual_seed(seed)


def _cosine_lr(optimizer: torch.optim.Optimizer, step: int, total_steps: int, base_lr: float) -> None:
    warmup = max(1, int(total_steps * 0.08))
    if step < warmup:
        lr = base_lr * (step + 1) / warmup
    else:
        prog = (step - warmup) / max(1, total_steps - warmup)
        lr = base_lr * (0.05 + 0.95 * 0.5 * (1.0 + math.cos(math.pi * prog)))
    for g in optimizer.param_groups:
        g["lr"] = lr


def _predict_body_ensemble(
    models: list[BodyBlockModel], pages: list[CachedPage]
) -> list[tuple[np.ndarray, float]]:
    for m in models:
        m.eval()
    results: list[tuple[np.ndarray, float]] = []
    with torch.inference_mode():
        for p in pages:
            bf = torch.from_numpy(p.body_block_features).unsqueeze(0)
            bt = torch.from_numpy(p.body_block_tokens).unsqueeze(0)
            pf = torch.from_numpy(p.body_page_features).unsqueeze(0)
            bp_acc = np.zeros((p.body_block_features.shape[0],), dtype=np.float32)
            ap_acc = 0.0
            for m in models:
                bl, al = m(bf, bt, pf)
                bp_acc += torch.sigmoid(bl[0]).numpy()
                ap_acc += float(torch.sigmoid(al[0]))
            results.append((bp_acc / len(models), ap_acc / len(models)))
    return results


def _score_body_preds(
    preds: list[tuple[np.ndarray, float]],
    pages: list[CachedPage],
    *,
    is_article_thresh: float = 0.5,
    block_thresh: float = 0.5,
) -> dict[str, float]:
    art_ok = 0
    body_90 = 0
    f1s: list[float] = []
    site_b90: dict[str, list[float]] = defaultdict(list)
    site_f1: dict[str, list[float]] = defaultdict(list)
    for (b_probs, a_prob), p in zip(preds, pages):
        pred_art = 1 if a_prob >= is_article_thresh else 0
        if pred_art == p.is_article:
            art_ok += 1
        if p.is_article == 0 and pred_art == 0:
            f1 = 1.0
        elif p.is_article == 0 or pred_art == 0:
            f1 = 0.0
        else:
            pm = (b_probs >= block_thresh).astype(np.float32)
            if pm.sum() == 0 and len(b_probs) > 0:
                pm[int(np.argmax(b_probs))] = 1.0
            inter = float(np.sum(pm * p.body_targets * p.block_words))
            pw = float(np.sum(pm * p.block_words))
            gw = float(np.sum(p.body_targets * p.block_words))
            f1 = (2.0 * inter / (pw + gw)) if (pw + gw) > 0 else 1.0
        f1s.append(f1)
        ok90 = float(f1 >= 0.90)
        body_90 += int(ok90)
        site_b90[p.website].append(ok90)
        site_f1[p.website].append(f1)
    n = max(1, len(pages))
    return {
        "is_article_acc": art_ok / n,
        "body_90": body_90 / n,
        "body_mean_f1": float(np.mean(f1s)) if f1s else 0.0,
        "site_macro_body_90": float(np.mean([np.mean(v) for v in site_b90.values()])),
        "site_macro_f1": float(np.mean([np.mean(v) for v in site_f1.values()])),
    }


def train_body_single(
    train_pages: list[CachedPage],
    val_pages: list[CachedPage] | None,
    *,
    epochs: int = 34,
    batch_size: int = 8,
    lr: float = 2e-3,
    weight_decay: float = 2e-2,
    seed: int = 42,
) -> tuple[BodyBlockModel, int]:
    _set_seed(seed)
    cfg = BodyModelConfig(
        block_feature_dim=train_pages[0].body_block_features.shape[1],
        page_feature_dim=train_pages[0].body_page_features.shape[0],
    )
    model = BodyBlockModel(cfg)
    opt = torch.optim.AdamW(model.parameters(), lr=lr, weight_decay=weight_decay)
    steps_per_epoch = math.ceil(len(train_pages) / batch_size)
    total_steps = epochs * steps_per_epoch

    n_pos_art = sum(p.is_article for p in train_pages)
    n_neg_art = max(1, len(train_pages) - n_pos_art)
    neg_art_boost = min(12.0, n_pos_art / n_neg_art)

    best_score = -1.0
    best_state = copy.deepcopy(model.state_dict())
    best_epoch = epochs
    step = 0

    for epoch in range(1, epochs + 1):
        model.train()
        noisy_lens = [
            (p.body_block_features.shape[0] + random.randint(-40, 40), idx)
            for idx, p in enumerate(train_pages)
        ]
        noisy_lens.sort()
        ordered_indices = [idx for _, idx in noisy_lens]
        batches = [
            ordered_indices[start : start + batch_size]
            for start in range(0, len(ordered_indices), batch_size)
        ]
        random.shuffle(batches)
        for batch_indices in batches:
            batch = [train_pages[i] for i in batch_indices]
            bsz = len(batch)
            max_l = max(p.body_block_features.shape[0] for p in batch)
            d_b = cfg.block_feature_dim
            k_t = batch[0].body_block_tokens.shape[1]

            bf = torch.zeros((bsz, max_l, d_b), dtype=torch.float32)
            bt = torch.zeros((bsz, max_l, k_t), dtype=torch.long)
            pf = torch.zeros((bsz, cfg.page_feature_dim), dtype=torch.float32)
            mask = torch.zeros((bsz, max_l), dtype=torch.bool)
            yt = torch.zeros((bsz, max_l), dtype=torch.float32)
            yw = torch.zeros((bsz, max_l), dtype=torch.float32)
            ya = torch.zeros((bsz,), dtype=torch.float32)
            sw = torch.zeros((bsz,), dtype=torch.float32)

            for i, p in enumerate(batch):
                l = p.body_block_features.shape[0]
                feat_np = p.body_block_features
                if epoch <= epochs - 5:
                    feat_np = feat_np + np.random.normal(0.0, 0.04, size=feat_np.shape).astype(np.float32)
                bf[i, :l] = torch.from_numpy(feat_np)
                bt[i, :l] = torch.from_numpy(p.body_block_tokens)
                pf[i] = torch.from_numpy(p.body_page_features)
                mask[i, :l] = True
                yt[i, :l] = torch.from_numpy(p.body_targets)
                yw[i, :l] = torch.from_numpy(p.block_words)
                ya[i] = float(p.is_article)
                sw[i] = p.sample_weight

            _cosine_lr(opt, step, total_steps, lr)
            step += 1

            b_logits, a_logits = model(bf, bt, pf, mask)
            art_w = torch.where(ya < 0.5, sw * neg_art_boost, sw)
            loss_art = (
                F.binary_cross_entropy_with_logits(a_logits, ya, reduction="none") * art_w
            ).sum() / art_w.sum().clamp_min(1e-6)

            bce_raw = F.binary_cross_entropy_with_logits(b_logits, yt, reduction="none")
            tok_w = (1.0 + 0.5 * torch.log1p(yw)) * mask.float()
            page_bce = (bce_raw * tok_w).sum(dim=1) / tok_w.sum(dim=1).clamp_min(1.0)
            loss_bce = (page_bce * sw).sum() / sw.sum().clamp_min(1e-6)

            probs = torch.sigmoid(b_logits) * mask.float()
            inter = (probs * yt * yw).sum(dim=1)
            denom = (probs * yw).sum(dim=1) + (yt * yw).sum(dim=1)
            is_pos_mask = (ya > 0.5).float()
            dice_loss_per_page = (1.0 - (2.0 * inter + 1.0) / (denom + 1.0)) * is_pos_mask
            loss_dice = (dice_loss_per_page * sw).sum() / (is_pos_mask * sw).sum().clamp_min(1.0)

            loss = loss_bce + 1.5 * loss_dice + 0.8 * loss_art
            opt.zero_grad(set_to_none=True)
            loss.backward()
            torch.nn.utils.clip_grad_norm_(model.parameters(), 2.0)
            opt.step()

        if val_pages is not None and ((epoch >= 10 and epoch % 2 == 0) or epoch >= epochs - 4):
            preds = _predict_body_ensemble([model], val_pages)
            vm = _score_body_preds(preds, val_pages)
            score = (
                0.35 * vm["body_90"]
                + 0.30 * vm["site_macro_body_90"]
                + 0.20 * vm["body_mean_f1"]
                + 0.15 * vm["is_article_acc"]
            )
            if score > best_score:
                best_score = score
                best_state = copy.deepcopy(model.state_dict())
                best_epoch = epoch

    if val_pages is not None:
        model.load_state_dict(best_state)
    return model, best_epoch


def _predict_ranker_ensemble(
    models: list[CandidateSetRanker], pages: list[CachedPage], task: str
) -> list[np.ndarray]:
    for m in models:
        m.eval()
    out: list[np.ndarray] = []
    with torch.inference_mode():
        for p in pages:
            feats = p.title_features if task == "title" else p.date_features
            toks = p.title_tokens if task == "title" else p.date_tokens
            ft = torch.from_numpy(feats).unsqueeze(0)
            tk = torch.from_numpy(toks).unsqueeze(0)
            prob_acc = np.zeros((feats.shape[0] + 1,), dtype=np.float32)
            for m in models:
                prob_acc += F.softmax(m(ft, tk)[0], dim=0).numpy()
            out.append(prob_acc / len(models))
    return out


def _score_ranker_preds(
    preds: list[np.ndarray], pages: list[CachedPage], task: str, *, missing_thresh: float = 0.5
) -> dict[str, float]:
    ok = 0
    site_ok: dict[str, list[float]] = defaultdict(list)
    for probs, p in zip(preds, pages):
        c = len(probs) - 1
        if task == "title":
            if p.is_article == 0:
                hit = True
            elif c == 0:
                hit = False
            else:
                best_real = int(np.argmax(probs[:-1]))
                hit = float(p.title_f1s[best_real]) >= 0.90
        else:
            if p.is_article == 0:
                hit = True
            else:
                best_idx = int(np.argmax(probs))
                pred_missing = best_idx == c or float(probs[-1]) >= missing_thresh
                gold_missing = p.date_target == c
                hit = pred_missing if gold_missing else ((not pred_missing) and (best_idx == p.date_target))
        ok += int(hit)
        site_ok[p.website].append(float(hit))
    return {
        "acc": ok / max(1, len(pages)),
        "site_macro_acc": float(np.mean([np.mean(v) for v in site_ok.values()])),
    }


def train_ranker_single(
    task: str,
    train_pages: list[CachedPage],
    val_pages: list[CachedPage] | None,
    *,
    epochs: int = 55,
    batch_size: int = 16,
    lr: float = 2e-3,
    weight_decay: float = 2.5e-2,
    seed: int = 42,
) -> tuple[CandidateSetRanker, int]:
    _set_seed(seed)
    feat_dim = (
        train_pages[0].title_features.shape[1]
        if task == "title"
        else train_pages[0].date_features.shape[1]
    )
    cfg = CandidateRankerConfig(feature_dim=feat_dim, text_buckets=2048, text_emb_dim=12)
    model = CandidateSetRanker(cfg)
    opt = torch.optim.AdamW(model.parameters(), lr=lr, weight_decay=weight_decay)

    active_train = [p for p in train_pages if p.is_article == 1]
    steps_per_epoch = math.ceil(len(active_train) / batch_size)
    total_steps = epochs * steps_per_epoch
    missing_boost = 1.5 if task == "date" else 1.0

    best_score = -1.0
    best_state = copy.deepcopy(model.state_dict())
    best_epoch = epochs
    step = 0

    for epoch in range(1, epochs + 1):
        model.train()
        order = list(range(len(active_train)))
        random.shuffle(order)
        for start in range(0, len(order), batch_size):
            batch = [active_train[i] for i in order[start : start + batch_size]]
            bsz = len(batch)
            feats_list = [p.title_features if task == "title" else p.date_features for p in batch]
            toks_list = [p.title_tokens if task == "title" else p.date_tokens for p in batch]
            max_c = max((f.shape[0] for f in feats_list), default=0)
            k_t = toks_list[0].shape[1] if toks_list and toks_list[0].ndim == 2 else 16

            ft = torch.zeros((bsz, max_c, feat_dim), dtype=torch.float32)
            tk = torch.zeros((bsz, max_c, k_t), dtype=torch.long)
            mask = torch.zeros((bsz, max_c), dtype=torch.bool)
            sw = torch.zeros((bsz,), dtype=torch.float32)

            for i, p in enumerate(batch):
                c = feats_list[i].shape[0]
                if c > 0:
                    f_np = feats_list[i]
                    if epoch <= epochs - 8:
                        f_np = f_np + np.random.normal(0.0, 0.04, size=f_np.shape).astype(np.float32)
                    ft[i, :c] = torch.from_numpy(f_np)
                    tk[i, :c] = torch.from_numpy(toks_list[i])
                    mask[i, :c] = True
                is_miss = False if task == "title" else (p.date_target == c)
                sw[i] = p.sample_weight * (missing_boost if is_miss else 1.0)

            _cosine_lr(opt, step, total_steps, lr)
            step += 1

            logits = model(ft, tk, mask if max_c > 0 else None)
            log_probs = F.log_softmax(logits, dim=-1)
            per_page_loss = []
            for i, p in enumerate(batch):
                c = feats_list[i].shape[0]
                if task == "title":
                    t_vec = p.title_targets
                    pos_idx = [j for j in range(c) if float(t_vec[j]) > 0.0]
                    if not pos_idx:
                        per_page_loss.append(-log_probs[i, max_c])
                    else:
                        per_page_loss.append(-torch.logsumexp(log_probs[i, pos_idx], dim=0))
                else:
                    target_slot = max_c if p.date_target == c else p.date_target
                    per_page_loss.append(-log_probs[i, target_slot])

            loss = (torch.stack(per_page_loss) * sw).sum() / sw.sum().clamp_min(1e-6)
            opt.zero_grad(set_to_none=True)
            loss.backward()
            torch.nn.utils.clip_grad_norm_(model.parameters(), 2.0)
            opt.step()

        if val_pages is not None and ((epoch >= 12 and epoch % 2 == 0) or epoch >= epochs - 6):
            vm = _score_ranker_preds(_predict_ranker_ensemble([model], val_pages, task), val_pages, task)
            score = 0.55 * vm["acc"] + 0.45 * vm["site_macro_acc"]
            if score > best_score:
                best_score = score
                best_state = copy.deepcopy(model.state_dict())
                best_epoch = epoch

    if val_pages is not None:
        model.load_state_dict(best_state)
    return model, best_epoch


def _compute_stage1_oof_and_attach(
    train_pages: list[CachedPage],
    val_pages: list[CachedPage],
    body_models: list[BodyBlockModel],
    title_models: list[CandidateSetRanker],
    date_models: list[CandidateSetRanker],
    *,
    body_thresh: float,
    date_missing_thresh: float,
    seed: int = 42,
    n_folds: int = 4,
    oof_cache_path: Path | None = None,
) -> dict[str, np.ndarray]:
    """Compute leakage-free site-grouped OOF Stage-1 features on train and attach to train & val."""
    t0 = time.perf_counter()
    oof_body_preds: dict[str, np.ndarray] = {}
    oof_title_preds: dict[str, tuple[str | None, int | None]] = {}
    oof_date_preds: dict[str, tuple[int, ...]] = {}

    if oof_cache_path is not None and oof_cache_path.exists():
        with np.load(oof_cache_path, allow_pickle=False) as d:
            meta_json = json.loads(str(d["oof_meta_json"]))
            for pid, row in meta_json.items():
                oof_body_preds[pid] = d[f"bp.{pid}"].astype(np.float32)
                oof_title_preds[pid] = (row["title_text"], row["title_idx"])
                oof_date_preds[pid] = tuple(int(x) for x in row["date_blocks"])
        loaded_from_cache = True
    else:
        loaded_from_cache = False
        sites = sorted({p.website for p in train_pages})
        rng = random.Random(seed)
        rng.shuffle(sites)
        site_to_fold = {s: i % n_folds for i, s in enumerate(sites)}

        for fold in range(n_folds):
            f_tr = [p for p in train_pages if site_to_fold[p.website] != fold]
            f_va = [p for p in train_pages if site_to_fold[p.website] == fold]
            b_mod, _ = train_body_single(f_tr, None, epochs=24, seed=seed + 100 + fold)
            t_mod, _ = train_ranker_single("title", f_tr, None, epochs=36, seed=seed + 200 + fold)
            d_mod, _ = train_ranker_single("date", f_tr, None, epochs=36, seed=seed + 300 + fold)

            b_preds = _predict_body_ensemble([b_mod], f_va)
            t_preds = _predict_ranker_ensemble([t_mod], f_va, "title")
            d_preds = _predict_ranker_ensemble([d_mod], f_va, "date")
            for p, (bp, _ap), tp, dp in zip(f_va, b_preds, t_preds, d_preds):
                oof_body_preds[p.page_id] = bp
                if p.title_cand_meta:
                    bi = int(np.argmax(tp[:-1]))
                    txt, bidx = p.title_cand_meta[bi]
                    oof_title_preds[p.page_id] = (txt, bidx if bidx is not None else p.best_heading_idx)
                else:
                    oof_title_preds[p.page_id] = (None, p.best_heading_idx)
                best_d = int(np.argmax(dp))
                if best_d < len(p.date_cand_blocks) and float(dp[-1]) < date_missing_thresh:
                    oof_date_preds[p.page_id] = p.date_cand_blocks[best_d]
                else:
                    oof_date_preds[p.page_id] = ()

        if oof_cache_path is not None:
            oof_cache_path.parent.mkdir(parents=True, exist_ok=True)
            save_dict: dict[str, np.ndarray] = {}
            meta_json = {}
            for pid in oof_body_preds:
                save_dict[f"bp.{pid}"] = oof_body_preds[pid].astype(np.float16)
                t_txt, t_idx = oof_title_preds[pid]
                meta_json[pid] = {
                    "title_text": t_txt,
                    "title_idx": t_idx,
                    "date_blocks": list(oof_date_preds[pid]),
                }
            save_dict["oof_meta_json"] = np.asarray(json.dumps(meta_json))
            np.savez_compressed(oof_cache_path, **save_dict)

    # Attach OOF Stage-1 features to train pages
    train_stage2_raw: list[np.ndarray] = []
    for p in train_pages:
        bp = oof_body_preds[p.page_id]
        t_txt, t_idx = oof_title_preds[p.page_id]
        d_blks = oof_date_preds[p.page_id]
        s2 = attach_stage1_author_features(
            p.author_raw_features,
            p.author_cands,
            bp,
            t_txt,
            t_idx,
            d_blks,
            body_thresh=body_thresh,
        )
        p.author_raw_features = s2
        if s2.size > 0:
            train_stage2_raw.append(s2)

    stacked = np.concatenate(train_stage2_raw, axis=0).astype(np.float64)
    mean = stacked.mean(axis=0).astype(np.float32)
    std = stacked.std(axis=0).astype(np.float32)
    std = np.where(std < 1e-5, 1.0, std).astype(np.float32)
    new_norm = {"mean": mean, "std": std}

    for p in train_pages:
        p.author_features = _norm(p.author_raw_features, mean, std)

    # Attach full-trained Stage-1 ensemble predictions to val pages (ZERO leakage!)
    val_b_preds = _predict_body_ensemble(body_models, val_pages)
    val_t_preds = _predict_ranker_ensemble(title_models, val_pages, "title")
    val_d_preds = _predict_ranker_ensemble(date_models, val_pages, "date")
    for p, (bp, _ap), tp, dp in zip(val_pages, val_b_preds, val_t_preds, val_d_preds):
        if p.title_cand_meta:
            bi = int(np.argmax(tp[:-1]))
            t_txt, bidx = p.title_cand_meta[bi]
            t_idx = bidx if bidx is not None else p.best_heading_idx
        else:
            t_txt, t_idx = None, p.best_heading_idx
        best_d = int(np.argmax(dp))
        if best_d < len(p.date_cand_blocks) and float(dp[-1]) < date_missing_thresh:
            d_blks = p.date_cand_blocks[best_d]
        else:
            d_blks = ()
        s2 = attach_stage1_author_features(
            p.author_raw_features,
            p.author_cands,
            bp,
            t_txt,
            t_idx,
            d_blks,
            body_thresh=body_thresh,
        )
        p.author_raw_features = s2
        p.author_features = _norm(s2, mean, std)

    src = "cached" if loaded_from_cache else f"{n_folds}-fold"
    print(
        f"  Stage-1 OOF ({src}, {time.perf_counter()-t0:.1f}s): author feature dim -> {mean.shape[0]}",
        flush=True,
    )
    return new_norm


def _predict_author_ensemble(
    models: list[AuthorCandidateClassifier], pages: list[CachedPage]
) -> list[np.ndarray]:
    for m in models:
        m.eval()
    out: list[np.ndarray] = []
    with torch.inference_mode():
        for p in pages:
            c = p.author_features.shape[0]
            if c == 0:
                out.append(np.empty((0,), dtype=np.float32))
                continue
            ft = torch.from_numpy(p.author_features).unsqueeze(0)
            nt = torch.from_numpy(p.author_name_tokens).unsqueeze(0)
            ct = torch.from_numpy(p.author_context_tokens).unsqueeze(0)
            acc = np.zeros((c,), dtype=np.float32)
            for m in models:
                cl, _ = m(ft, nt, ct)
                acc += torch.sigmoid(cl[0]).numpy()
            out.append(acc / len(models))
    return out


def _score_author_preds(
    preds: list[np.ndarray], pages: list[CachedPage], *, author_thresh: float = 0.5
) -> dict[str, float]:
    exact_ok = 0
    f1_90_ok = 0
    f1s: list[float] = []
    site_ex: dict[str, list[float]] = defaultdict(list)
    site_90: dict[str, list[float]] = defaultdict(list)
    for c_probs, p in zip(preds, pages):
        pm = (
            np.zeros_like(c_probs, dtype=np.float32)
            if p.is_article == 0
            else (c_probs >= author_thresh).astype(np.float32)
        )
        gm = p.author_targets
        gs, ps = float(gm.sum()), float(pm.sum())
        if gs == 0 and ps == 0:
            ex, f1 = True, 1.0
        elif gs == 0 or ps == 0:
            ex, f1 = False, 0.0
        else:
            inter = float(np.sum(pm * gm))
            ex = (inter == gs) and (inter == ps)
            f1 = (2.0 * inter) / (gs + ps)
        exact_ok += int(ex)
        ok90 = ex or f1 >= 0.90
        f1_90_ok += int(ok90)
        f1s.append(f1)
        site_ex[p.website].append(float(ex))
        site_90[p.website].append(float(ok90))
    n = max(1, len(pages))
    return {
        "exact_acc": exact_ok / n,
        "f1_90_acc": f1_90_ok / n,
        "mean_f1": float(np.mean(f1s)) if f1s else 0.0,
        "site_macro_exact": float(np.mean([np.mean(v) for v in site_ex.values()])),
        "site_macro_90": float(np.mean([np.mean(v) for v in site_90.values()])),
    }


def train_author_single(
    train_pages: list[CachedPage],
    val_pages: list[CachedPage] | None,
    normalizer: dict[str, np.ndarray],
    *,
    epochs: int = 80,
    batch_size: int = 16,
    lr: float = 2e-3,
    weight_decay: float = 3e-2,
    seed: int = 42,
) -> tuple[AuthorCandidateClassifier, int]:
    _set_seed(seed)
    feat_dim = train_pages[0].author_features.shape[1]
    cfg = AuthorModelConfig(feature_dim=feat_dim)
    model = AuthorCandidateClassifier(cfg)
    opt = torch.optim.AdamW(model.parameters(), lr=lr, weight_decay=weight_decay)

    active_train = [p for p in train_pages if p.is_article == 1]
    steps_per_epoch = math.ceil(len(active_train) / batch_size)
    total_steps = epochs * steps_per_epoch

    norm_mean = normalizer["mean"]
    norm_std = normalizer["std"]
    zero_val = np.clip((0.0 - norm_mean) / norm_std, -8.0, 8.0).astype(np.float32)

    def _make_cms_decoy(is_org: bool, num_cands: int) -> np.ndarray:
        raw = np.zeros((feat_dim,), dtype=np.float32)
        raw[14] = 1.0
        raw[16] = 0.0 if is_org else 1.0
        raw[17] = 1.0 if is_org else 0.0
        raw[18] = 1.0
        raw[19] = 1.0
        raw[20] = 1.0
        raw[23] = 1.0
        raw[25] = 1.0
        raw[26] = 1.0
        raw[27] = 1.0 if is_org else 0.0
        raw[39] = 1.0
        raw[40] = 1.0
        raw[42] = 1.0
        raw[52] = 1.0 if is_org else 0.0
        raw[53] = 0.25
        raw[54] = 0.25
        raw[55] = 1.0
        raw[57] = 1.0
        raw[60] = math.log1p(1.0)
        raw[61] = math.log1p(num_cands + 1)
        raw[62] = 1.0
        s1 = AUTHOR_FEATURE_DIM
        if feat_dim >= s1 + 10:
            raw[s1 + 0] = 0.0  # max_body_prob
            raw[s1 + 1] = 0.0  # min_body_prob
            raw[s1 + 2] = 0.0  # is_in_pred_body
            raw[s1 + 3] = 1.0  # dist_to_pred_title
            raw[s1 + 4] = 1.0  # dist_to_body_start
            raw[s1 + 5] = 1.0  # dist_to_body_end
            raw[s1 + 6] = 0.0  # is_between_title_and_body
            raw[s1 + 7] = 0.0  # name_in_pred_title
            raw[s1 + 8] = 1.0  # dist_to_pred_date
            raw[s1 + 9] = 0.0  # shares_pred_date_block
        return np.clip((raw - norm_mean) / norm_std, -8.0, 8.0).astype(np.float32)

    def _make_secondary_role_decoy(real_pos_raw: np.ndarray) -> np.ndarray:
        """Clone a real visible author card and flip its secondary-role-card flag to 1 (y=0)."""
        raw = real_pos_raw.copy()
        raw[14:25] = 0.0  # secondary credits (Tech Editor / Reviewer) are not in article author metadata
        raw[51] = random.choice((0.0, 1.0))  # teach model col 63 (pure secondary role card) is the signal, not col 51 alone
        raw[63] = 1.0  # is_pure_secondary_role_card (e.g. Tech Editor / Reviewer)
        raw[46] = 0.0  # had_by_prefix = 0
        raw[67] = 0.0  # has_explicit_author_label = 0
        return np.clip((raw - norm_mean) / norm_std, -8.0, 8.0).astype(np.float32)

    def _make_in_body_speaker_decoy(real_pos_raw: np.ndarray) -> np.ndarray:
        """Simulate an interviewee/speaker/guest mentioned inside body prose (y=0)."""
        raw = real_pos_raw.copy()
        raw[2] = 0.0   # no rel="author"
        raw[3] = 0.0   # no itemprop="author"
        raw[4] = 0.0   # no author class
        raw[5] = 0.0   # no byline class
        raw[7] = 0.0   # no /author/ href
        raw[10] = 0.0  # not in <address>/<dl>
        raw[13] = 0.0  # not in avatar/bio block
        raw[14:25] = 0.0  # not in metadata
        raw[31] = 0.0  # not in <header>
        raw[43] = 0.0  # not before_main_prose
        raw[44] = 0.0  # not after_main_prose
        raw[46] = 0.0  # no by prefix
        raw[65] = 0.0  # doesn't share strong author block
        raw[67] = 0.0  # no explicit author label
        s1 = AUTHOR_FEATURE_DIM
        if feat_dim >= s1 + 10:
            raw[s1 + 0] = random.uniform(0.85, 0.99)  # max_body_prob HIGH
            raw[s1 + 1] = random.uniform(0.85, 0.99)  # min_body_prob HIGH
            raw[s1 + 2] = 1.0                         # is_in_pred_body = 1
            raw[s1 + 3] = random.uniform(0.2, 0.8)    # dist_to_pred_title
            raw[s1 + 4] = random.uniform(0.15, 0.9)   # AFTER body_start (inside body!)
            raw[s1 + 6] = 0.0                         # NOT between title and body
            raw[s1 + 8] = random.uniform(0.3, 1.0)    # far from pred date
            raw[s1 + 9] = 0.0                         # does NOT share pred date block
        return np.clip((raw - norm_mean) / norm_std, -8.0, 8.0).astype(np.float32)

    pos_cand_weight = 3.5
    neg_page_boost = 2.5

    best_score = -1.0
    best_state = copy.deepcopy(model.state_dict())
    best_epoch = 1
    step = 0

    for epoch in range(1, epochs + 1):
        model.train()
        order = list(range(len(active_train)))
        random.shuffle(order)
        for start in range(0, len(order), batch_size):
            batch = [active_train[i] for i in order[start : start + batch_size]]
            bsz = len(batch)
            aug_items: list[tuple[np.ndarray, np.ndarray, np.ndarray, np.ndarray]] = []
            for p in batch:
                f_np = p.author_features.copy()
                n_np = p.author_name_tokens.copy()
                c_np = p.author_context_tokens.copy()
                y_np = p.author_targets.copy()
                c = f_np.shape[0]
                if c > 0 and epoch <= epochs - 10:
                    pos_indices = [idx for idx, val in enumerate(y_np) if val > 0.5]
                    # Tailwind / utility-CSS template dropout: simulate modern blogs with
                    # NO semantic `author`/`byline` CSS classes, NO <header>, NO JSON-LD —
                    # forcing the model to rely on universal Title/Date/Body layout geometry!
                    tailwind_dropped = False
                    s1 = AUTHOR_FEATURE_DIM
                    if (
                        pos_indices
                        and feat_dim >= s1 + 10
                        and random.random() < 0.35
                        and all(
                            p.author_raw_features[idx, 0] > 0.5
                            and (
                                p.author_raw_features[idx, s1 + 6] > 0.5
                                or p.author_raw_features[idx, s1 + 3] <= 0.12
                                or p.author_raw_features[idx, s1 + 8] <= 0.10
                                or p.author_raw_features[idx, s1 + 9] > 0.5
                            )
                            for idx in pos_indices
                        )
                    ):
                        tailwind_dropped = True
                        drop_cols = [
                            2, 3, 4, 5, 6, 7, 8, 10, 13,
                            14, 15, 16, 17, 18, 19, 20, 21, 22, 23, 24, 25, 26,
                            31, 65,
                        ]
                        if random.random() < 0.50:
                            drop_cols.extend((29, 48))  # also simulate non-<article> + adjacent-block date layouts
                        for col in drop_cols:
                            f_np[:, col] = zero_val[col]
                        c_np[:, :] = 0
                    elif p.has_authors > 0.5 and random.random() < 0.30:
                        for col in (14, 15, 16, 17, 18, 19, 20, 21, 22, 23, 24):
                            f_np[:, col] = zero_val[col]
                    extra_f, extra_n, extra_c, extra_y = [], [], [], []
                    # 1. Synthetic <head>-only CMS-editor decoys
                    if p.has_authors > 0.5 and not tailwind_dropped and random.random() < 0.55:
                        n_dec = random.choice((1, 2))
                        for d in range(n_dec):
                            extra_f.append(_make_cms_decoy(is_org=(d == 1 and random.random() < 0.4), num_cands=c))
                            extra_n.append(np.random.randint(1, cfg.name_buckets, size=(n_np.shape[1],), dtype=np.int64))
                            extra_c.append(np.zeros((c_np.shape[1],), dtype=np.int64))
                            extra_y.append(0.0)
                    # 2. Synthetic standalone secondary-role card decoy (Tech Editor / Reviewer)
                    if pos_indices and random.random() < 0.35:
                        src_idx = random.choice(pos_indices)
                        extra_f.append(_make_secondary_role_decoy(p.author_raw_features[src_idx]))
                        extra_n.append(np.random.randint(1, cfg.name_buckets, size=(n_np.shape[1],), dtype=np.int64))
                        extra_c.append(c_np[src_idx].copy())
                        extra_y.append(0.0)
                    # 3. Synthetic in-body speaker/interviewee decoy
                    if pos_indices and random.random() < 0.35:
                        src_idx = random.choice(pos_indices)
                        extra_f.append(_make_in_body_speaker_decoy(p.author_raw_features[src_idx]))
                        extra_n.append(np.random.randint(1, cfg.name_buckets, size=(n_np.shape[1],), dtype=np.int64))
                        extra_c.append(np.zeros((c_np.shape[1],), dtype=np.int64))
                        extra_y.append(0.0)
                    if extra_f:
                        f_np = np.concatenate((f_np, np.stack(extra_f)), axis=0)
                        n_np = np.concatenate((n_np, np.stack(extra_n)), axis=0)
                        c_np = np.concatenate((c_np, np.stack(extra_c)), axis=0)
                        y_np = np.concatenate((y_np, np.asarray(extra_y, dtype=np.float32)), axis=0)
                    f_np = f_np + np.random.normal(0.0, 0.04, size=f_np.shape).astype(np.float32)
                aug_items.append((f_np, n_np, c_np, y_np))

            max_c = max((item[0].shape[0] for item in aug_items), default=0)
            k_n = aug_items[0][1].shape[1] if max_c > 0 else 16
            k_c = aug_items[0][2].shape[1] if max_c > 0 else 16

            ft = torch.zeros((bsz, max_c, feat_dim), dtype=torch.float32)
            nt = torch.zeros((bsz, max_c, k_n), dtype=torch.long)
            ct = torch.zeros((bsz, max_c, k_c), dtype=torch.long)
            mask = torch.zeros((bsz, max_c), dtype=torch.bool)
            yt = torch.zeros((bsz, max_c), dtype=torch.float32)
            yh = torch.zeros((bsz,), dtype=torch.float32)
            sw = torch.zeros((bsz,), dtype=torch.float32)

            for i, (p, (f_np, n_np, c_np, y_np)) in enumerate(zip(batch, aug_items)):
                c = f_np.shape[0]
                if c > 0:
                    ft[i, :c] = torch.from_numpy(f_np)
                    nt[i, :c] = torch.from_numpy(n_np)
                    ct[i, :c] = torch.from_numpy(c_np)
                    mask[i, :c] = True
                    yt[i, :c] = torch.from_numpy(y_np)
                yh[i] = p.has_authors
                sw[i] = p.sample_weight * (neg_page_boost if p.has_authors < 0.5 else 1.0)

            _cosine_lr(opt, step, total_steps, lr)
            step += 1

            c_logits, h_logits = model(ft, nt, ct, mask if max_c > 0 else None)
            loss_has = (
                F.binary_cross_entropy_with_logits(h_logits, yh, reduction="none") * sw
            ).sum() / sw.sum().clamp_min(1e-6)

            if max_c > 0:
                p_sig = torch.sigmoid(c_logits)
                pt = torch.where(yt > 0.5, p_sig, 1.0 - p_sig)
                focal = (1.0 - pt).pow(1.0)
                bce = F.binary_cross_entropy_with_logits(c_logits, yt, reduction="none")
                cw = torch.where(yt > 0.5, pos_cand_weight, 1.0) * mask.float()
                page_cand_loss = (bce * focal * cw).sum(dim=1) / cw.sum(dim=1).clamp_min(1.0)
                loss_cand = (page_cand_loss * sw).sum() / sw.sum().clamp_min(1e-6)
            else:
                loss_cand = torch.tensor(0.0)

            loss = loss_cand + 0.3 * loss_has
            opt.zero_grad(set_to_none=True)
            loss.backward()
            torch.nn.utils.clip_grad_norm_(model.parameters(), 2.0)
            opt.step()

        if val_pages is not None and ((epoch >= 14 and epoch % 2 == 0) or epoch >= epochs - 6):
            vm = _score_author_preds(_predict_author_ensemble([model], val_pages), val_pages)
            score = (
                0.40 * vm["exact_acc"]
                + 0.40 * vm["site_macro_exact"]
                + 0.10 * vm["f1_90_acc"]
                + 0.10 * vm["mean_f1"]
            )
            if score > best_score:
                best_score = score
                best_state = copy.deepcopy(model.state_dict())
                best_epoch = epoch

    if val_pages is not None:
        model.load_state_dict(best_state)
    return model, best_epoch


def train_all(
    prepared_dir: Path = Path("data/learned_extraction/v2_semantic/prepared"),
    output_bundle: Path = Path("data/learned_extraction/v2_semantic/models/v2_bundle.npz"),
    *,
    seed: int = 42,
    site_weight_alpha: float = 0.75,
    k_body: int = 3,
    k_title: int = 1,
    k_date: int = 3,
    k_author: int = 3,
    stage1_cache_dir: Path | None = None,
) -> dict[str, Any]:
    torch.set_num_threads(1)
    t0 = time.perf_counter()
    normalizers = load_normalizers(prepared_dir)
    train_pages = load_cached_split(
        prepared_dir, "train", normalizers, site_weight_alpha=site_weight_alpha
    )
    val_pages = load_cached_split(prepared_dir, "validation", normalizers, site_weight_alpha=0.0)

    print(
        f"Training V2 Stage-1 -> Stage-2 on {len(train_pages)} train / {len(val_pages)} val "
        f"(seeds={seed}, K=(body={k_body}, title={k_title}, date={k_date}, author={k_author}))...",
        flush=True,
    )

    stage1_pt = stage1_cache_dir / "stage1_models.pt" if stage1_cache_dir is not None else None
    stage1_oof_npz = stage1_cache_dir / "stage1_oof.npz" if stage1_cache_dir is not None else None

    if stage1_pt is not None and stage1_pt.exists():
        ckpt = torch.load(stage1_pt, map_location="cpu", weights_only=False)
        body_cfg = BodyModelConfig(**ckpt["body_cfg"])
        title_cfg = CandidateRankerConfig(**ckpt["title_cfg"])
        date_cfg = CandidateRankerConfig(**ckpt["date_cfg"])
        body_models = []
        for sd in ckpt["body_states"]:
            m = BodyBlockModel(body_cfg)
            m.load_state_dict(sd)
            body_models.append(m)
        title_models = []
        for sd in ckpt["title_states"]:
            m = CandidateSetRanker(title_cfg)
            m.load_state_dict(sd)
            title_models.append(m)
        date_models = []
        for sd in ckpt["date_states"]:
            m = CandidateSetRanker(date_cfg)
            m.load_state_dict(sd)
            date_models.append(m)
        body_stats = ckpt["body_stats"]
        title_stats = ckpt["title_stats"]
        date_stats = ckpt["date_stats"]
        best_b_th = float(body_stats["body_block_threshold"])
        best_d_th = float(date_stats["missing_threshold"])
        print("  Loaded cached Stage-1 models (Body + Title + Date) from", stage1_pt, flush=True)
    else:
        # --- Stage 1A: Body ensemble ---
        t1 = time.perf_counter()
        body_models = []
        body_epochs: list[int] = []
        for k in range(k_body):
            m, ep = train_body_single(train_pages, val_pages, seed=seed + k * 17)
            body_models.append(m)
            body_epochs.append(ep)
        val_body_preds = _predict_body_ensemble(body_models, val_pages)
        best_a_th, best_a_acc = 0.5, -1.0
        for th in np.linspace(0.25, 0.80, 23):
            acc = float(np.mean([(1 if ap >= th else 0) == p.is_article for (_, ap), p in zip(val_body_preds, val_pages)]))
            if acc > best_a_acc or (acc == best_a_acc and abs(th - 0.5) < abs(best_a_th - 0.5)):
                best_a_acc, best_a_th = acc, float(th)
        best_b_th, best_b_obj = 0.5, -1.0
        for th in np.linspace(0.30, 0.75, 19):
            m = _score_body_preds(val_body_preds, val_pages, is_article_thresh=best_a_th, block_thresh=float(th))
            obj = 0.5 * m["body_90"] + 0.35 * m["site_macro_body_90"] + 0.15 * m["body_mean_f1"]
            if obj > best_b_obj or (obj == best_b_obj and abs(th - 0.5) < abs(best_b_th - 0.5)):
                best_b_obj, best_b_th = obj, float(th)
        body_stats = _score_body_preds(val_body_preds, val_pages, is_article_thresh=best_a_th, block_thresh=best_b_th)
        body_stats.update({
            "epochs": body_epochs,
            "is_article_threshold": round(best_a_th, 4),
            "body_block_threshold": round(best_b_th, 4),
            "params": sum(count_parameters(m) for m in body_models),
        })
        print(f"  Body   ({time.perf_counter()-t1:.1f}s):", json.dumps(body_stats), flush=True)

        # --- Stage 1B: Title ensemble ---
        t1 = time.perf_counter()
        title_models = []
        title_epochs: list[int] = []
        for k in range(k_title):
            m, ep = train_ranker_single("title", train_pages, val_pages, seed=seed + 1 + k * 17)
            title_models.append(m)
            title_epochs.append(ep)
        val_title_preds = _predict_ranker_ensemble(title_models, val_pages, "title")
        title_stats = _score_ranker_preds(val_title_preds, val_pages, "title")
        title_stats.update({
            "epochs": title_epochs,
            "missing_threshold": 0.5,
            "params": sum(count_parameters(m) for m in title_models),
        })
        print(f"  Title  ({time.perf_counter()-t1:.1f}s):", json.dumps(title_stats), flush=True)

        # --- Stage 1C: Date ensemble ---
        t1 = time.perf_counter()
        date_models = []
        date_epochs: list[int] = []
        for k in range(k_date):
            m, ep = train_ranker_single("date", train_pages, val_pages, seed=seed + 2 + k * 17)
            date_models.append(m)
            date_epochs.append(ep)
        val_date_preds = _predict_ranker_ensemble(date_models, val_pages, "date")
        best_d_th, best_d_obj = 0.5, -1.0
        for th in np.linspace(0.30, 0.85, 23):
            m = _score_ranker_preds(val_date_preds, val_pages, "date", missing_thresh=float(th))
            obj = 0.55 * m["acc"] + 0.45 * m["site_macro_acc"]
            if obj > best_d_obj or (obj == best_d_obj and abs(th - 0.5) < abs(best_d_th - 0.5)):
                best_d_obj, best_d_th = obj, float(th)
        date_stats = _score_ranker_preds(val_date_preds, val_pages, "date", missing_thresh=best_d_th)
        date_stats.update({
            "epochs": date_epochs,
            "missing_threshold": round(best_d_th, 4),
            "params": sum(count_parameters(m) for m in date_models),
        })
        print(f"  Date   ({time.perf_counter()-t1:.1f}s):", json.dumps(date_stats), flush=True)

        if stage1_pt is not None:
            from dataclasses import asdict
            stage1_pt.parent.mkdir(parents=True, exist_ok=True)
            torch.save(
                {
                    "body_cfg": asdict(body_models[0].config),
                    "title_cfg": asdict(title_models[0].config),
                    "date_cfg": asdict(date_models[0].config),
                    "body_states": [m.state_dict() for m in body_models],
                    "title_states": [m.state_dict() for m in title_models],
                    "date_states": [m.state_dict() for m in date_models],
                    "body_stats": body_stats,
                    "title_stats": title_stats,
                    "date_stats": date_stats,
                },
                stage1_pt,
            )

    # --- Stage 1 -> Stage 2 OOF attachment ---
    normalizers["author"] = _compute_stage1_oof_and_attach(
        train_pages,
        val_pages,
        body_models,
        title_models,
        date_models,
        body_thresh=best_b_th,
        date_missing_thresh=best_d_th,
        seed=seed,
        n_folds=4,
        oof_cache_path=stage1_oof_npz,
    )

    # --- Stage 2: Author ensemble ---
    t1 = time.perf_counter()
    author_models: list[AuthorCandidateClassifier] = []
    author_epochs: list[int] = []
    for k in range(k_author):
        m, ep = train_author_single(
            train_pages, val_pages, normalizers["author"], seed=seed + 3 + k * 17
        )
        author_models.append(m)
        author_epochs.append(ep)
    val_author_preds = _predict_author_ensemble(author_models, val_pages)
    best_au_th, best_au_obj = 0.5, -1.0
    for th in np.linspace(0.25, 0.85, 25):
        m = _score_author_preds(val_author_preds, val_pages, author_thresh=float(th))
        obj = 0.45 * m["exact_acc"] + 0.45 * m["site_macro_exact"] + 0.10 * m["mean_f1"]
        if obj > best_au_obj or (obj == best_au_obj and abs(th - 0.5) < abs(best_au_th - 0.5)):
            best_au_obj, best_au_th = obj, float(th)
    author_stats = _score_author_preds(val_author_preds, val_pages, author_thresh=best_au_th)
    author_stats.update({
        "epochs": author_epochs,
        "author_threshold": round(best_au_th, 4),
        "has_authors_threshold": 0.0,
        "params": sum(count_parameters(m) for m in author_models),
    })
    print(f"  Author ({time.perf_counter()-t1:.1f}s):", json.dumps(author_stats), flush=True)

    thresholds = {
        "is_article": body_stats["is_article_threshold"],
        "body_block": body_stats["body_block_threshold"],
        "title_missing": title_stats["missing_threshold"],
        "date_missing": date_stats["missing_threshold"],
        "author": author_stats["author_threshold"],
        "has_authors": 0.0,
    }
    total_params = (
        body_stats["params"]
        + title_stats["params"]
        + date_stats["params"]
        + author_stats["params"]
    )
    bundle_bytes = export_bundle_npz(
        output_bundle,
        body_model=body_models,
        title_model=title_models,
        date_model=date_models,
        author_model=author_models,
        normalizers=normalizers,
        thresholds=thresholds,
        metadata={
            "seed": seed,
            "site_weight_alpha": site_weight_alpha,
            "total_params": total_params,
            "train_pages": len(train_pages),
            "val_pages": len(val_pages),
            "stage1_conditioned": True,
        },
        fp16=True,
    )
    summary = {
        "elapsed_seconds": round(time.perf_counter() - t0, 2),
        "bundle_path": str(output_bundle),
        "bundle_bytes": bundle_bytes,
        "bundle_kb": round(bundle_bytes / 1024, 1),
        "bundle_mb": round(bundle_bytes / (1024 * 1024), 3),
        "total_params": total_params,
        "thresholds": thresholds,
        "validation": {
            "body": body_stats,
            "title": title_stats,
            "date": date_stats,
            "author": author_stats,
        },
    }
    summary_path = output_bundle.with_suffix(".summary.json")
    summary_path.write_text(json.dumps(summary, indent=2, sort_keys=True) + "\n", encoding="utf-8")
    return summary


def _fit_normalizer(arrays: list[np.ndarray]) -> dict[str, np.ndarray]:
    non_empty = [a for a in arrays if a.size > 0]
    stacked = np.concatenate(non_empty, axis=0).astype(np.float64)
    mean = stacked.mean(axis=0).astype(np.float32)
    std = stacked.std(axis=0).astype(np.float32)
    std = np.where(std < 1e-5, 1.0, std).astype(np.float32)
    return {"mean": mean, "std": std}


def _load_raw_splits_and_normalize(
    prepared_dir: Path,
    splits: tuple[str, ...],
    *,
    site_weight_alpha: float = 0.75,
) -> tuple[list[CachedPage], dict[str, dict[str, np.ndarray]]]:
    """Load prepared pages from given splits and fit normalizers strictly on those splits."""
    raw_items: list[dict[str, Any]] = []
    for sp in splits:
        for p in sorted((prepared_dir / sp).glob("*.npz")):
            with np.load(p, allow_pickle=False) as d:
                bhi_raw = int(d["best_heading_idx"]) if "best_heading_idx" in d.files else -1
                t_meta_raw = json.loads(str(d["title_cand_meta_json"])) if "title_cand_meta_json" in d.files else []
                d_meta_raw = json.loads(str(d["date_cand_meta_json"])) if "date_cand_meta_json" in d.files else []
                a_meta_raw = json.loads(str(d["author_cand_meta_json"])) if "author_cand_meta_json" in d.files else []
                raw_items.append({
                    "page_id": str(d["page_id"]),
                    "website": str(d["website"]),
                    "is_article": int(d["is_article"]),
                    "best_heading_idx": None if bhi_raw < 0 else bhi_raw,
                    "body_block_features": d["body_block_features"].astype(np.float32),
                    "body_block_tokens": d["body_block_tokens"].astype(np.int64),
                    "body_page_features": d["body_page_features"].astype(np.float32),
                    "body_targets": d["body_targets"].astype(np.float32),
                    "block_words": d["block_words"].astype(np.float32),
                    "title_features": d["title_features"].astype(np.float32),
                    "title_tokens": d["title_tokens"].astype(np.int64),
                    "title_targets": d["title_targets"].astype(np.float32),
                    "title_f1s": d["title_f1s"].astype(np.float32),
                    "title_cand_meta": [(str(r[0]), None if int(r[1]) < 0 else int(r[1])) for r in t_meta_raw],
                    "date_features": d["date_features"].astype(np.float32),
                    "date_tokens": d["date_tokens"].astype(np.int64),
                    "date_target": int(d["date_target"]),
                    "date_cand_blocks": [tuple(int(x) for x in r) for r in d_meta_raw],
                    "author_raw_features": d["author_features"].astype(np.float32),
                    "author_name_tokens": d["author_name_tokens"].astype(np.int64),
                    "author_context_tokens": d["author_context_tokens"].astype(np.int64),
                    "author_targets": d["author_targets"].astype(np.float32),
                    "author_cands": [
                        AuthorCandidate(
                            name=str(r[0]),
                            norm_key=str(r[1]),
                            block_indices=tuple(int(x) for x in r[2]),
                            seen_visible=bool(r[3]),
                            seen_in_meta=bool(r[4]),
                        )
                        for r in a_meta_raw
                    ],
                    "has_authors": float(d["has_authors"]),
                    "gold_author_count": int(d["gold_author_count"]),
                })

    normalizers = {
        "body_block": _fit_normalizer([r["body_block_features"] for r in raw_items]),
        "body_page": _fit_normalizer([r["body_page_features"][None, :] for r in raw_items]),
        "title": _fit_normalizer([r["title_features"] for r in raw_items]),
        "date": _fit_normalizer([r["date_features"] for r in raw_items]),
        "author": _fit_normalizer([r["author_raw_features"] for r in raw_items]),
    }

    site_counts = Counter(r["website"] for r in raw_items)
    raw_weights = [1.0 / (site_counts[r["website"]] ** site_weight_alpha) for r in raw_items]
    mean_w = float(np.mean(raw_weights)) if raw_weights else 1.0
    pages: list[CachedPage] = []
    for r, w in zip(raw_items, raw_weights):
        pages.append(
            CachedPage(
                page_id=r["page_id"],
                website=r["website"],
                is_article=r["is_article"],
                best_heading_idx=r["best_heading_idx"],
                body_block_features=_norm(r["body_block_features"], normalizers["body_block"]["mean"], normalizers["body_block"]["std"]),
                body_block_tokens=r["body_block_tokens"],
                body_page_features=_norm(r["body_page_features"], normalizers["body_page"]["mean"], normalizers["body_page"]["std"]),
                body_targets=r["body_targets"],
                block_words=r["block_words"],
                title_features=_norm(r["title_features"], normalizers["title"]["mean"], normalizers["title"]["std"]),
                title_tokens=r["title_tokens"],
                title_targets=r["title_targets"],
                title_f1s=r["title_f1s"],
                title_cand_meta=r["title_cand_meta"],
                date_features=_norm(r["date_features"], normalizers["date"]["mean"], normalizers["date"]["std"]),
                date_tokens=r["date_tokens"],
                date_target=r["date_target"],
                date_cand_blocks=r["date_cand_blocks"],
                author_raw_features=r["author_raw_features"],
                author_features=_norm(r["author_raw_features"], normalizers["author"]["mean"], normalizers["author"]["std"]),
                author_name_tokens=r["author_name_tokens"],
                author_context_tokens=r["author_context_tokens"],
                author_targets=r["author_targets"],
                author_cands=r["author_cands"],
                has_authors=r["has_authors"],
                gold_author_count=r["gold_author_count"],
                sample_weight=w / mean_w,
            )
        )
    return pages, normalizers


def _fit_gbdt_is_article(pages: list[CachedPage], seeds: Sequence[int]) -> list[Any]:
    from sklearn.ensemble import HistGradientBoostingClassifier

    xa = np.concatenate([p.body_page_features[None, :] for p in pages], axis=0)
    ya = np.asarray([p.is_article for p in pages], dtype=np.int32)
    wa = np.asarray(
        [p.sample_weight * (6.0 if p.is_article == 0 else 1.0) for p in pages], dtype=np.float32
    )
    return [
        HistGradientBoostingClassifier(
            max_iter=100,
            max_depth=4,
            learning_rate=0.06,
            l2_regularization=2.0,
            min_samples_leaf=5,
            random_state=int(s),
        ).fit(xa, ya, sample_weight=wa)
        for s in seeds
    ]


def _fit_gbdt_body_p1(pages: list[CachedPage], seeds: Sequence[int]) -> list[Any]:
    from sklearn.ensemble import HistGradientBoostingClassifier

    xb, yb, wb = [], [], []
    for p in pages:
        if p.is_article == 0 or p.body_block_features.shape[0] == 0:
            continue
        xb.append(build_body_window_features(p.body_block_features, p.body_page_features))
        yb.append(p.body_targets.astype(np.int32))
        wb.append(
            (
                (1.0 + 0.5 * np.log1p(p.block_words))
                * (p.sample_weight / max(1.0, float(p.body_targets.shape[0])))
            ).astype(np.float32)
        )
    x_all, y_all, w_all = np.concatenate(xb), np.concatenate(yb), np.concatenate(wb)
    return [
        HistGradientBoostingClassifier(
            max_iter=180,
            max_depth=6,
            learning_rate=0.05,
            l2_regularization=3.0,
            min_samples_leaf=25,
            random_state=int(s),
        ).fit(x_all, y_all, sample_weight=w_all)
        for s in seeds
    ]


def _fit_gbdt_body_p2(
    pages: list[CachedPage], p1_by_id: dict[str, np.ndarray], seeds: Sequence[int]
) -> list[Any]:
    from sklearn.ensemble import HistGradientBoostingClassifier

    xb, yb, wb = [], [], []
    for p in pages:
        if p.is_article == 0 or p.body_block_features.shape[0] == 0:
            continue
        xb.append(build_body_pass2_features(p.body_block_features, p1_by_id[p.page_id]))
        yb.append(p.body_targets.astype(np.int32))
        wb.append(
            (
                (1.0 + 0.5 * np.log1p(p.block_words))
                * (p.sample_weight / max(1.0, float(p.body_targets.shape[0])))
            ).astype(np.float32)
        )
    x_all, y_all, w_all = np.concatenate(xb), np.concatenate(yb), np.concatenate(wb)
    return [
        HistGradientBoostingClassifier(
            max_iter=100,
            max_depth=4,
            learning_rate=0.05,
            l2_regularization=4.0,
            min_samples_leaf=30,
            random_state=int(s),
        ).fit(x_all, y_all, sample_weight=w_all)
        for s in seeds
    ]


def _fit_gbdt_date(pages: list[CachedPage], seeds: Sequence[int]) -> list[Any]:
    from sklearn.ensemble import HistGradientBoostingClassifier

    xd, yd, wd = [], [], []
    for p in pages:
        if p.is_article == 0 or p.date_features.shape[0] == 0:
            continue
        c = p.date_features.shape[0]
        xd.append(build_candidate_rel_features(p.date_features))
        y = np.zeros(c, dtype=np.int32)
        if p.date_target < c:
            y[p.date_target] = 1
        yd.append(y)
        wd.append(np.full(c, p.sample_weight / max(1, c), dtype=np.float32))
    x_all, y_all, w_all = np.concatenate(xd), np.concatenate(yd), np.concatenate(wd)
    return [
        HistGradientBoostingClassifier(
            max_iter=150,
            max_depth=5,
            learning_rate=0.05,
            l2_regularization=2.0,
            min_samples_leaf=10,
            random_state=int(s),
        ).fit(x_all, y_all, sample_weight=w_all)
        for s in seeds
    ]


def _fit_gbdt_author_p1(pages: list[CachedPage], seeds: Sequence[int]) -> list[Any]:
    from sklearn.ensemble import HistGradientBoostingClassifier

    xa, ya, wa = [], [], []
    s1 = AUTHOR_FEATURE_DIM
    for p in pages:
        if p.is_article == 0 or p.author_raw_features.shape[0] == 0:
            continue
        s2 = p.author_raw_features
        y = p.author_targets
        c = s2.shape[0]
        bw = (np.where(y > 0.5, 2.5, 1.0) * (p.sample_weight / max(1, c))).astype(np.float32)
        xa.append(build_candidate_rel_features(s2))
        ya.append(y.astype(np.int32))
        wa.append(bw)
        # Light synthetic CMS-editor + in-body speaker + secondary-role decoys (0.35 weight)
        pos_idx = [i for i, v in enumerate(y) if v > 0.5]
        if pos_idx:
            dec_rows = []
            # 1. <head>-only CMS-editor decoy
            dec = np.zeros((s2.shape[1],), dtype=np.float32)
            dec[14] = 1.0; dec[16] = 1.0; dec[18] = 1.0; dec[19] = 1.0
            dec[20] = 1.0; dec[23] = 1.0; dec[25] = 1.0; dec[26] = 1.0
            dec[39] = 1.0; dec[40] = 1.0; dec[42] = 1.0; dec[53] = 0.25
            dec[54] = 0.25; dec[55] = 1.0; dec[57] = 1.0; dec[60] = math.log1p(1.0)
            dec[61] = math.log1p(c + 1); dec[62] = 1.0
            if s2.shape[1] >= s1 + 10:
                dec[s1 + 3] = 1.0; dec[s1 + 4] = 1.0; dec[s1 + 5] = 1.0; dec[s1 + 8] = 1.0
            dec_rows.append(dec)
            # 2. In-body speaker decoy
            spk = s2[pos_idx[0]].copy()
            for col in (2, 3, 4, 5, 7, 10, 13, 14, 15, 16, 17, 18, 19, 20, 21, 22, 23, 24, 31, 43, 44, 46, 65, 67):
                spk[col] = 0.0
            if s2.shape[1] >= s1 + 10:
                spk[s1 + 0] = 0.95; spk[s1 + 1] = 0.95; spk[s1 + 2] = 1.0
                spk[s1 + 3] = 0.4; spk[s1 + 4] = 0.4; spk[s1 + 6] = 0.0
                spk[s1 + 8] = 0.5; spk[s1 + 9] = 0.0
            dec_rows.append(spk)
            # 3. Secondary-role card decoy
            sec = s2[pos_idx[0]].copy()
            sec[14:25] = 0.0; sec[63] = 1.0; sec[46] = 0.0; sec[67] = 0.0
            dec_rows.append(sec)
            aug_s2 = np.concatenate((s2, np.stack(dec_rows)), axis=0)
            aug_y = np.concatenate((y, np.zeros(len(dec_rows), dtype=np.float32)), axis=0)
            aug_w = (
                np.where(aug_y > 0.5, 2.5, 1.0) * (p.sample_weight / max(1, len(aug_y))) * 0.35
            ).astype(np.float32)
            xa.append(build_candidate_rel_features(aug_s2))
            ya.append(aug_y.astype(np.int32))
            wa.append(aug_w)

    x_all, y_all, w_all = np.concatenate(xa), np.concatenate(ya), np.concatenate(wa)
    return [
        HistGradientBoostingClassifier(
            max_iter=220,
            max_depth=5,
            learning_rate=0.04,
            l2_regularization=4.0,
            min_samples_leaf=20,
            random_state=int(s),
        ).fit(x_all, y_all, sample_weight=w_all)
        for s in seeds
    ]


def _fit_gbdt_author_p2(
    pages: list[CachedPage], p1_by_id: dict[str, np.ndarray], seeds: Sequence[int]
) -> list[Any]:
    from sklearn.ensemble import HistGradientBoostingClassifier

    xa, ya, wa = [], [], []
    for p in pages:
        if p.is_article == 0 or p.author_raw_features.shape[0] == 0:
            continue
        p2_x = build_author_pass2_features(
            p.author_raw_features, [c.block_indices for c in p.author_cands], p1_by_id[p.page_id]
        )
        y = p.author_targets
        xa.append(p2_x)
        ya.append(y.astype(np.int32))
        wa.append(
            (np.where(y > 0.5, 2.0, 1.0) * (p.sample_weight / max(1, len(y)))).astype(np.float32)
        )
    x_all, y_all, w_all = np.concatenate(xa), np.concatenate(ya), np.concatenate(wa)
    return [
        HistGradientBoostingClassifier(
            max_iter=120,
            max_depth=4,
            learning_rate=0.04,
            l2_regularization=5.0,
            min_samples_leaf=25,
            random_state=int(s),
        ).fit(x_all, y_all, sample_weight=w_all)
        for s in seeds
    ]


def train_trainval_cv(
    prepared_dir: Path = Path("data/learned_extraction/v2_semantic/prepared"),
    output_bundle: Path = Path("data/learned_extraction/v2_semantic/models/v2_hybrid_bundle.npz"),
    *,
    seed: int = 42,
    site_weight_alpha: float = 0.75,
    n_folds: int = 5,
    k_body: int = 2,
    k_title: int = 2,
    k_date: int = 2,
    k_author: int = 2,
) -> dict[str, Any]:
    """5-fold site-grouped Hybrid (Neural + Flat GBDT) CV on `train+val` (64 sites) -> refit.

    The held-out `test` split (31 unseen websites) is NEVER loaded or touched.
    All blend weights and decision thresholds are calibrated strictly on 64-site OOF CV!
    """
    torch.set_num_threads(1)
    t0 = time.perf_counter()
    pages, normalizers = _load_raw_splits_and_normalize(
        prepared_dir, ("train", "validation"), site_weight_alpha=site_weight_alpha
    )
    sites = sorted({p.website for p in pages})
    rng = random.Random(seed)
    rng.shuffle(sites)
    site_to_fold = {s: i % n_folds for i, s in enumerate(sites)}

    print(
        f"Training V2 Hybrid (Neural + Flat GBDT) {n_folds}-fold CV + 64-site refit on {len(pages)} "
        f"train+val pages ({len(sites)} websites; test strictly blind!), K_nn=({k_body},{k_title},{k_date},{k_author})...",
        flush=True,
    )

    # --- 1. 5-fold Stage-1 OOF CV: Neural + GBDT ---
    t1 = time.perf_counter()
    oof_nn_body: dict[str, tuple[np.ndarray, float]] = {}
    oof_gb_art: dict[str, float] = {}
    oof_gb_b1: dict[str, np.ndarray] = {}
    oof_title: dict[str, np.ndarray] = {}
    oof_nn_date: dict[str, np.ndarray] = {}
    oof_gb_date: dict[str, np.ndarray] = {}

    for fold in range(n_folds):
        f_tr = [p for p in pages if site_to_fold[p.website] != fold]
        f_va = [p for p in pages if site_to_fold[p.website] == fold]
        # Neural Stage-1
        b_m, _ = train_body_single(f_tr, None, epochs=20, seed=seed + 100 + fold)
        t_m, _ = train_ranker_single("title", f_tr, None, epochs=30, seed=seed + 200 + fold)
        d_m, _ = train_ranker_single("date", f_tr, None, epochs=28, seed=seed + 300 + fold)
        # GBDT Stage-1
        gb_a = _fit_gbdt_is_article(f_tr, [seed + 100 + fold])[0]
        gb_b1 = _fit_gbdt_body_p1(f_tr, [seed + 100 + fold])[0]
        gb_d = _fit_gbdt_date(f_tr, [seed + 300 + fold])[0]

        for p, bp in zip(f_va, _predict_body_ensemble([b_m], f_va)):
            oof_nn_body[p.page_id] = bp
        for p, tp in zip(f_va, _predict_ranker_ensemble([t_m], f_va, "title")):
            oof_title[p.page_id] = tp
        for p, dp in zip(f_va, _predict_ranker_ensemble([d_m], f_va, "date")):
            oof_nn_date[p.page_id] = dp
        for p in f_va:
            oof_gb_art[p.page_id] = float(gb_a.predict_proba(p.body_page_features[None, :])[0, 1])
            if p.body_block_features.shape[0] > 0:
                wx = build_body_window_features(p.body_block_features, p.body_page_features)
                oof_gb_b1[p.page_id] = gb_b1.predict_proba(wx)[:, 1].astype(np.float32)
            else:
                oof_gb_b1[p.page_id] = np.empty((0,), dtype=np.float32)
            if p.date_features.shape[0] > 0:
                oof_gb_date[p.page_id] = gb_d.predict_proba(
                    build_candidate_rel_features(p.date_features)
                )[:, 1].astype(np.float32)
            else:
                oof_gb_date[p.page_id] = np.empty((0,), dtype=np.float32)

    # 5-fold Body GBDT Pass-2 (uses OOF Pass-1 -> ZERO leakage!)
    oof_gb_b2: dict[str, np.ndarray] = {}
    for fold in range(n_folds):
        f_tr = [p for p in pages if site_to_fold[p.website] != fold]
        f_va = [p for p in pages if site_to_fold[p.website] == fold]
        gb_b2 = _fit_gbdt_body_p2(f_tr, oof_gb_b1, [seed + 150 + fold])[0]
        for p in f_va:
            if p.body_block_features.shape[0] > 0:
                p2x = build_body_pass2_features(p.body_block_features, oof_gb_b1[p.page_id])
                oof_gb_b2[p.page_id] = gb_b2.predict_proba(p2x)[:, 1].astype(np.float32)
            else:
                oof_gb_b2[p.page_id] = np.empty((0,), dtype=np.float32)

    # Calibrate Stage-1 blend weights & thresholds on ALL 805 OOF pages across 64 unseen sites
    # Keep true balanced hybrids (neither Neural nor GBDT collapsed to 0) for unseen-site robustness!
    best_w_art, best_a_th, best_a_acc = 0.35, 0.5, -1.0
    for w_a in (0.25, 0.35, 0.50):
        for th in np.linspace(0.40, 0.60, 9):
            acc = float(
                np.mean(
                    [
                        (1 if (w_a * oof_gb_art[p.page_id] + (1.0 - w_a) * oof_nn_body[p.page_id][1]) >= th else 0)
                        == p.is_article
                        for p in pages
                    ]
                )
            )
            if acc > best_a_acc or (
                acc == best_a_acc and (abs(th - 0.5) + 0.1 * abs(w_a - 0.35)) < (abs(best_a_th - 0.5) + 0.1 * abs(best_w_art - 0.35))
            ):
                best_a_acc, best_w_art, best_a_th = acc, float(w_a), float(th)

    best_w_body, best_b_th, best_b_obj = 0.50, 0.5, -1.0
    for w_b in (0.35, 0.50, 0.60):
        blended_b = [
            (
                (w_b * oof_gb_b2[p.page_id] + (1.0 - w_b) * oof_nn_body[p.page_id][0]).astype(np.float32),
                best_w_art * oof_gb_art[p.page_id] + (1.0 - best_w_art) * oof_nn_body[p.page_id][1],
            )
            for p in pages
        ]
        for th in np.linspace(0.425, 0.575, 7):
            m = _score_body_preds(blended_b, pages, is_article_thresh=best_a_th, block_thresh=float(th))
            obj = 0.45 * m["body_90"] + 0.35 * m["site_macro_body_90"] + 0.20 * m["body_mean_f1"]
            if obj > best_b_obj or (obj == best_b_obj and abs(th - 0.5) < abs(best_b_th - 0.5)):
                best_b_obj, best_w_body, best_b_th = obj, float(w_b), float(th)

    oof_body_blend: dict[str, np.ndarray] = {
        p.page_id: (best_w_body * oof_gb_b2[p.page_id] + (1.0 - best_w_body) * oof_nn_body[p.page_id][0]).astype(np.float32)
        for p in pages
    }
    oof_body_list = [
        (oof_body_blend[p.page_id], best_w_art * oof_gb_art[p.page_id] + (1.0 - best_w_art) * oof_nn_body[p.page_id][1])
        for p in pages
    ]

    # Calibrate Date blend weight & missing threshold on ALL 805 OOF pages (keep true hybrid!)
    best_w_date, best_d_th, best_d_obj = 0.55, 0.65, -1.0
    for w_d in (0.40, 0.50, 0.60, 0.70):
        d_preds_w = []
        for p in pages:
            nn_d = oof_nn_date[p.page_id]
            gb_d = oof_gb_date[p.page_id]
            if len(gb_d) == 0:
                d_preds_w.append(np.array([1.0], dtype=np.float32))
            else:
                sc = w_d * gb_d + (1.0 - w_d) * nn_d[:-1]
                mp = w_d * max(0.0, 1.0 - float(np.max(gb_d))) + (1.0 - w_d) * float(nn_d[-1])
                d_preds_w.append(np.append(sc, mp).astype(np.float32))
        for th in np.linspace(0.50, 0.92, 15):
            ok = 0
            site_ok: dict[str, list[float]] = defaultdict(list)
            for pr, p in zip(d_preds_w, pages):
                c = len(pr) - 1
                if p.is_article == 0:
                    hit = True
                elif c == 0:
                    hit = p.date_target == 0
                else:
                    best_i = int(np.argmax(pr[:-1]))
                    pred_m = float(pr[-1]) >= float(th)
                    gold_m = p.date_target == c
                    hit = pred_m if gold_m else ((not pred_m) and best_i == p.date_target)
                ok += int(hit)
                site_ok[p.website].append(float(hit))
            acc = ok / len(pages)
            sm = float(np.mean([np.mean(v) for v in site_ok.values()]))
            obj = 0.55 * acc + 0.45 * sm
            if obj > best_d_obj or (obj == best_d_obj and abs(th - 0.75) < abs(best_d_th - 0.75)):
                best_d_obj, best_w_date, best_d_th = obj, float(w_d), float(th)

    oof_date_blend: dict[str, np.ndarray] = {}
    d_ok = 0
    d_site_ok: dict[str, list[float]] = defaultdict(list)
    for p in pages:
        nn_d = oof_nn_date[p.page_id]
        gb_d = oof_gb_date[p.page_id]
        if len(gb_d) == 0:
            pr = np.array([1.0], dtype=np.float32)
        else:
            sc = best_w_date * gb_d + (1.0 - best_w_date) * nn_d[:-1]
            mp = best_w_date * max(0.0, 1.0 - float(np.max(gb_d))) + (1.0 - best_w_date) * float(nn_d[-1])
            pr = np.append(sc, mp).astype(np.float32)
        oof_date_blend[p.page_id] = pr
        c = len(pr) - 1
        if p.is_article == 0:
            hit = True
        elif c == 0:
            hit = p.date_target == 0
        else:
            best_i = int(np.argmax(pr[:-1]))
            pred_m = float(pr[-1]) >= best_d_th
            gold_m = p.date_target == c
            hit = pred_m if gold_m else ((not pred_m) and best_i == p.date_target)
        d_ok += int(hit)
        d_site_ok[p.website].append(float(hit))

    cv_body_stats = _score_body_preds(oof_body_list, pages, is_article_thresh=best_a_th, block_thresh=best_b_th)
    cv_title_stats = _score_ranker_preds([oof_title[p.page_id] for p in pages], pages, "title")
    cv_date_stats = {
        "acc": d_ok / len(pages),
        "site_macro_acc": float(np.mean([np.mean(v) for v in d_site_ok.values()])),
        "w_gbdt": best_w_date,
        "missing_threshold": round(best_d_th, 4),
    }
    print(f"  5-Fold Stage-1 Hybrid OOF ({time.perf_counter()-t1:.1f}s):", flush=True)
    print("    OOF Body :", json.dumps({**cv_body_stats, "w_art": best_w_art, "w_body": best_w_body, "a_th": round(best_a_th, 4), "b_th": round(best_b_th, 4)}), flush=True)
    print("    OOF Title:", json.dumps(cv_title_stats), flush=True)
    print("    OOF Date :", json.dumps(cv_date_stats), flush=True)

    # --- 2. Attach OOF Stage-1 features to all 805 pages & fit Stage-2 author normalizer ---
    s2_raws: list[np.ndarray] = []
    for p in pages:
        bp = oof_body_blend[p.page_id]
        tp = oof_title[p.page_id]
        dp = oof_date_blend[p.page_id]
        if p.title_cand_meta:
            bi = int(np.argmax(tp[:-1]))
            t_txt, bidx = p.title_cand_meta[bi]
            t_idx = bidx if bidx is not None else p.best_heading_idx
        else:
            t_txt, t_idx = None, p.best_heading_idx
        c_d = len(dp) - 1
        if c_d > 0 and float(dp[-1]) < best_d_th:
            best_d = int(np.argmax(dp[:-1]))
            d_blks = p.date_cand_blocks[best_d]
        else:
            d_blks = ()
        s2 = attach_stage1_author_features(
            p.author_raw_features, p.author_cands, bp, t_txt, t_idx, d_blks, body_thresh=best_b_th
        )
        p.author_raw_features = s2
        if s2.size > 0:
            s2_raws.append(s2)

    normalizers["author"] = _fit_normalizer(s2_raws)
    for p in pages:
        p.author_features = _norm(p.author_raw_features, normalizers["author"]["mean"], normalizers["author"]["std"])

    # --- 3. 5-fold Stage-2 Author OOF CV: 2-Pass GBDT + Regularized Set Transformer ---
    t1 = time.perf_counter()
    oof_nn_au: dict[str, np.ndarray] = {}
    oof_gb_a1: dict[str, np.ndarray] = {}
    for fold in range(n_folds):
        f_tr = [p for p in pages if site_to_fold[p.website] != fold]
        f_va = [p for p in pages if site_to_fold[p.website] == fold]
        a_nn, _ = train_author_single(f_tr, None, normalizers["author"], epochs=48, seed=seed + 400 + fold)
        a_gb1 = _fit_gbdt_author_p1(f_tr, [seed + 400 + fold])[0]
        for p, ap in zip(f_va, _predict_author_ensemble([a_nn], f_va)):
            oof_nn_au[p.page_id] = ap
        for p in f_va:
            if p.author_raw_features.shape[0] > 0:
                oof_gb_a1[p.page_id] = a_gb1.predict_proba(
                    build_candidate_rel_features(p.author_raw_features)
                )[:, 1].astype(np.float32)
            else:
                oof_gb_a1[p.page_id] = np.empty((0,), dtype=np.float32)

    oof_gb_a2: dict[str, np.ndarray] = {}
    for fold in range(n_folds):
        f_tr = [p for p in pages if site_to_fold[p.website] != fold]
        f_va = [p for p in pages if site_to_fold[p.website] == fold]
        a_gb2 = _fit_gbdt_author_p2(f_tr, oof_gb_a1, [seed + 450 + fold])[0]
        for p in f_va:
            if p.author_raw_features.shape[0] > 0:
                p2x = build_author_pass2_features(
                    p.author_raw_features, [c.block_indices for c in p.author_cands], oof_gb_a1[p.page_id]
                )
                oof_gb_a2[p.page_id] = a_gb2.predict_proba(p2x)[:, 1].astype(np.float32)
            else:
                oof_gb_a2[p.page_id] = np.empty((0,), dtype=np.float32)

    best_w_au, best_au_th, best_au_obj = 0.50, 0.5, -1.0
    for w_au in (0.40, 0.50, 0.60):
        blended_au = [
            (w_au * oof_gb_a2[p.page_id] + (1.0 - w_au) * oof_nn_au[p.page_id]).astype(np.float32)
            for p in pages
        ]
        for th in np.linspace(0.35, 0.65, 13):
            m = _score_author_preds(blended_au, pages, author_thresh=float(th))
            obj = 0.45 * m["exact_acc"] + 0.45 * m["site_macro_exact"] + 0.10 * m["mean_f1"]
            if obj > best_au_obj or (obj == best_au_obj and abs(th - 0.5) < abs(best_au_th - 0.5)):
                best_au_obj, best_w_au, best_au_th = obj, float(w_au), float(th)

    oof_au_final = [
        (best_w_au * oof_gb_a2[p.page_id] + (1.0 - best_w_au) * oof_nn_au[p.page_id]).astype(np.float32)
        for p in pages
    ]
    cv_author_stats = _score_author_preds(oof_au_final, pages, author_thresh=best_au_th)
    cv_author_stats.update({"w_gbdt": best_w_au, "au_th": round(best_au_th, 4)})
    print(f"  5-Fold Stage-2 Hybrid Author OOF ({time.perf_counter()-t1:.1f}s):", json.dumps(cv_author_stats), flush=True)

    # --- 4. Final production Hybrid refit on ALL 64 train+val websites (805 pages) ---
    t1 = time.perf_counter()
    body_models = [train_body_single(pages, None, epochs=20, seed=seed + k * 17)[0] for k in range(k_body)]
    title_models = [train_ranker_single("title", pages, None, epochs=30, seed=seed + 1 + k * 17)[0] for k in range(k_title)]
    date_models = [train_ranker_single("date", pages, None, epochs=28, seed=seed + 2 + k * 17)[0] for k in range(k_date)]
    author_models = [
        train_author_single(pages, None, normalizers["author"], epochs=48, seed=seed + 3 + k * 17)[0]
        for k in range(k_author)
    ]

    gb_art_clfs = _fit_gbdt_is_article(pages, [seed + 10, seed + 27])
    gb_b1_clfs = _fit_gbdt_body_p1(pages, [seed + 11, seed + 28])
    gb_b2_clfs = _fit_gbdt_body_p2(pages, oof_gb_b1, [seed + 12, seed + 29])
    gb_d_clfs = _fit_gbdt_date(pages, [seed + 13, seed + 30, seed + 47])
    gb_a1_clfs = _fit_gbdt_author_p1(pages, [seed + 14, seed + 31, seed + 48])
    gb_a2_clfs = _fit_gbdt_author_p2(pages, oof_gb_a1, [seed + 15, seed + 32, seed + 49])

    gbdt_arrays: dict[str, np.ndarray] = {}
    gbdt_arrays.update(pack_hist_gbdt(gb_art_clfs, "is_article"))
    gbdt_arrays.update(pack_hist_gbdt(gb_b1_clfs, "body_p1"))
    gbdt_arrays.update(pack_hist_gbdt(gb_b2_clfs, "body_p2"))
    gbdt_arrays.update(pack_hist_gbdt(gb_d_clfs, "date"))
    gbdt_arrays.update(pack_hist_gbdt(gb_a1_clfs, "author_p1"))
    gbdt_arrays.update(pack_hist_gbdt(gb_a2_clfs, "author_p2"))
    print(f"  Final 64-site Hybrid refit ({time.perf_counter()-t1:.1f}s) complete.", flush=True)

    thresholds = {
        "is_article": round(best_a_th, 4),
        "body_block": round(best_b_th, 4),
        "title_missing": 0.5,
        "date_missing": round(best_d_th, 4),
        "author": round(best_au_th, 4),
        "has_authors": 0.0,
    }
    blend_weights = {
        "is_article_gbdt": best_w_art,
        "body_gbdt": best_w_body,
        "date_gbdt": best_w_date,
        "author_gbdt": best_w_au,
    }
    total_params = (
        sum(count_parameters(m) for m in body_models)
        + sum(count_parameters(m) for m in title_models)
        + sum(count_parameters(m) for m in date_models)
        + sum(count_parameters(m) for m in author_models)
    )
    bundle_bytes = export_bundle_npz(
        output_bundle,
        body_model=body_models,
        title_model=title_models,
        date_model=date_models,
        author_model=author_models,
        normalizers=normalizers,
        thresholds=thresholds,
        gbdt_arrays=gbdt_arrays,
        blend_weights=blend_weights,
        metadata={
            "seed": seed,
            "site_weight_alpha": site_weight_alpha,
            "total_params": total_params,
            "train_pages": len(pages),
            "train_websites": len(sites),
            "cv_folds": n_folds,
            "stage1_conditioned": True,
            "mode": "hybrid_trainval_cv_refit",
        },
        fp16=True,
    )
    summary = {
        "elapsed_seconds": round(time.perf_counter() - t0, 2),
        "bundle_path": str(output_bundle),
        "bundle_bytes": bundle_bytes,
        "bundle_kb": round(bundle_bytes / 1024, 1),
        "bundle_mb": round(bundle_bytes / (1024 * 1024), 3),
        "total_params": total_params,
        "thresholds": thresholds,
        "blend_weights": blend_weights,
        "oof_cv_64sites": {
            "body": cv_body_stats,
            "title": cv_title_stats,
            "date": cv_date_stats,
            "author": cv_author_stats,
        },
    }
    summary_path = output_bundle.with_suffix(".summary.json")
    summary_path.write_text(json.dumps(summary, indent=2, sort_keys=True) + "\n", encoding="utf-8")
    return summary


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument(
        "--prepared-dir",
        type=Path,
        default=Path("data/learned_extraction/v2_semantic/prepared"),
    )
    parser.add_argument(
        "--output-bundle",
        type=Path,
        default=Path("data/learned_extraction/v2_semantic/models/v2_bundle.npz"),
    )
    parser.add_argument("--seed", type=int, default=42)
    parser.add_argument("--site-weight-alpha", type=float, default=0.75)
    parser.add_argument("--k-body", type=int, default=3)
    parser.add_argument("--k-title", type=int, default=1)
    parser.add_argument("--k-date", type=int, default=3)
    parser.add_argument("--k-author", type=int, default=3)
    parser.add_argument("--stage1-cache-dir", type=Path, default=None)
    parser.add_argument(
        "--train-on-trainval",
        action="store_true",
        help="Run 5-fold site-grouped CV on train+validation (64 sites) and refit on all 64 sites (test stays blind).",
    )
    args = parser.parse_args()
    if args.train_on_trainval:
        res = train_trainval_cv(
            args.prepared_dir,
            args.output_bundle,
            seed=args.seed,
            site_weight_alpha=args.site_weight_alpha,
            k_body=args.k_body,
            k_title=args.k_title,
            k_date=args.k_date,
            k_author=args.k_author,
        )
    else:
        res = train_all(
            args.prepared_dir,
            args.output_bundle,
            seed=args.seed,
            site_weight_alpha=args.site_weight_alpha,
            k_body=args.k_body,
            k_title=args.k_title,
            k_date=args.k_date,
            k_author=args.k_author,
            stage1_cache_dir=args.stage1_cache_dir,
        )
    print(json.dumps(res, indent=2))
