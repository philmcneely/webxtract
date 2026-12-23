"""Deterministic GBDT feature transforms shared by Python Tiny v9 inference."""

from __future__ import annotations

from typing import Sequence

import numpy as np


def build_body_window_features(
    block_features: np.ndarray, page_features: np.ndarray
) -> np.ndarray:
    """Build ``[L, 6 * D_b + D_p]`` windowed sequence features for Body GBDT Pass 1."""
    length, dim = block_features.shape
    if length == 0:
        return np.zeros((0, 6 * dim + page_features.shape[0]), dtype=np.float32)
    bf = np.asarray(block_features, dtype=np.float32)
    pf = np.asarray(page_features, dtype=np.float32)
    z = np.zeros((1, dim), dtype=np.float32)
    prev1 = np.concatenate((z, bf[:-1]), axis=0)
    next1 = np.concatenate((bf[1:], z), axis=0)

    cs = np.concatenate(
        (np.zeros((1, dim), dtype=np.float64), np.cumsum(bf, axis=0, dtype=np.float64)),
        axis=0,
    )
    idx = np.arange(length)

    def window_mean(half: int) -> np.ndarray:
        lo = np.maximum(0, idx - half)
        hi = np.minimum(length, idx + half + 1)
        return ((cs[hi] - cs[lo]) / (hi - lo)[:, None]).astype(np.float32)

    pf_exp = np.broadcast_to(pf[None, :], (length, pf.shape[0]))
    return np.concatenate(
        (bf, prev1, next1, window_mean(2), window_mean(7), window_mean(15), pf_exp),
        axis=1,
    ).astype(np.float32)


def build_candidate_rel_features(features: np.ndarray) -> np.ndarray:
    """Append page-relative ``(x - mean, x - max, count, is_only)`` columns."""
    n_cands, dim = features.shape
    if n_cands == 0:
        return np.zeros((0, dim * 3 + 2), dtype=np.float32)
    xf = np.asarray(features, dtype=np.float32)
    mean = np.mean(xf, axis=0, keepdims=True)
    mx = np.max(xf, axis=0, keepdims=True)
    n_col = np.full((n_cands, 1), float(n_cands), dtype=np.float32)
    only_col = np.full((n_cands, 1), 1.0 if n_cands == 1 else 0.0, dtype=np.float32)
    return np.concatenate((xf, xf - mean, xf - mx, n_col, only_col), axis=1).astype(np.float32)


def build_author_pass2_features(
    stage2_features: np.ndarray,
    candidate_block_indices: Sequence[Sequence[int]],
    pass1_probs: np.ndarray,
) -> np.ndarray:
    """Build ``[C, D_s2 + 10]`` cross-candidate consensus features for Author Pass 2."""
    n_cands, dim = stage2_features.shape
    if n_cands == 0:
        return np.zeros((0, dim + 10), dtype=np.float32)
    s2 = np.asarray(stage2_features, dtype=np.float32)
    p1 = np.asarray(pass1_probs, dtype=np.float32)
    max_p1 = float(np.max(p1))
    vis_human = [float(p1[j]) for j in range(n_cands) if s2[j, 0] > 0.5 and s2[j, 52] < 0.5]
    max_vis_human = max(vis_human) if vis_human else 0.0
    sorted_p1 = np.sort(p1)
    second_p1 = float(sorted_p1[-2]) if n_cands >= 2 else 0.0
    n_ge_50 = float(np.sum(p1 >= 0.5))

    blk_sets = [set(blks) for blks in candidate_block_indices]
    extra = np.zeros((n_cands, 10), dtype=np.float32)
    for i in range(n_cands):
        extra[i, 0] = p1[i]
        extra[i, 1] = max_p1
        extra[i, 2] = p1[i] - max_p1
        extra[i, 3] = 1.0 if p1[i] >= max_p1 - 1e-6 else 0.0
        extra[i, 4] = p1[i] - second_p1
        extra[i, 5] = max_vis_human
        extra[i, 6] = n_ge_50
        same_b = [
            float(p1[j])
            for j in range(n_cands)
            if j != i and blk_sets[i] and (blk_sets[i] & blk_sets[j])
        ]
        extra[i, 7] = max(same_b) if same_b else 0.0
        near_b: list[float] = []
        if candidate_block_indices[i]:
            for j in range(n_cands):
                if j == i or not candidate_block_indices[j]:
                    continue
                if min(
                    abs(a - b)
                    for a in candidate_block_indices[i]
                    for b in candidate_block_indices[j]
                ) <= 2:
                    near_b.append(float(p1[j]))
        extra[i, 8] = max(near_b) if near_b else 0.0
        extra[i, 9] = float(np.sum(p1 > p1[i])) / max(1, n_cands - 1)
    return np.concatenate((s2, extra), axis=1).astype(np.float32)
