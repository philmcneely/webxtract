"""Compact vectorized flat-array GBDT serializer and zero-dependency pure-NumPy engine.

Packs ``sklearn.ensemble.HistGradientBoostingClassifier`` ensembles into padded
dense ``[T, M]`` arrays (``< 50 KB`` per 150-tree model in compressed ``.npz``)
so Python evaluates ALL ``T`` trees across ALL ``N`` rows simultaneously in at
most ``max_depth`` (4–6) vectorized NumPy steps (``< 1.5 ms`` per page), and
JavaScript evaluates the exact same arrays in ``< 0.3 ms`` with ZERO
``scikit-learn`` dependency at inference time.
"""

from __future__ import annotations

from typing import Any, Sequence

import numpy as np


def pack_hist_gbdt(clfs: Sequence[Any], prefix: str) -> dict[str, np.ndarray]:
    """Pack one or more fitted binary ``HistGradientBoostingClassifier`` models.

    Stores each member as dense ``[T, M]`` arrays (``feature_idx``, ``threshold``,
    ``left``, ``right``, ``value``) plus scalar ``baseline`` and ``max_depth``.
    Leaf nodes have ``feature_idx == -1`` and self-loop ``left == right == idx``
    so vectorized fixed-depth traversal requires ZERO branching or active masks!
    """
    out: dict[str, np.ndarray] = {}
    out[f"{prefix}.num_members"] = np.asarray([len(clfs)], dtype=np.int32)
    for m_idx, clf in enumerate(clfs):
        mp = f"{prefix}.m{m_idx}"
        n_trees = len(clf._predictors)
        max_nodes = max(len(row[0].nodes) for row in clf._predictors)
        max_depth = max(int(row[0].nodes["depth"].max()) for row in clf._predictors)

        feat = np.full((n_trees, max_nodes), -1, dtype=np.int16)
        thr = np.zeros((n_trees, max_nodes), dtype=np.float32)
        left = np.broadcast_to(np.arange(max_nodes, dtype=np.int16)[None, :], (n_trees, max_nodes)).copy()
        right = left.copy()
        val = np.zeros((n_trees, max_nodes), dtype=np.float32)

        for t, row in enumerate(clf._predictors):
            nodes = row[0].nodes
            n = len(nodes)
            is_leaf = nodes["is_leaf"].astype(bool)
            feat[t, :n] = np.where(is_leaf, -1, nodes["feature_idx"]).astype(np.int16)
            thr[t, :n] = nodes["num_threshold"].astype(np.float32)
            # Self-loop leaves so fixed-depth traversal stays on the reached leaf!
            node_ids = np.arange(n, dtype=np.int16)
            left[t, :n] = np.where(is_leaf, node_ids, nodes["left"].astype(np.int16))
            right[t, :n] = np.where(is_leaf, node_ids, nodes["right"].astype(np.int16))
            val[t, :n] = nodes["value"].astype(np.float32)

        out[f"{mp}.baseline"] = np.asarray(
            [float(clf._baseline_prediction[0, 0])], dtype=np.float32
        )
        out[f"{mp}.max_depth"] = np.asarray([max_depth], dtype=np.int32)
        out[f"{mp}.feature_idx"] = feat
        out[f"{mp}.threshold"] = thr
        out[f"{mp}.left"] = left
        out[f"{mp}.right"] = right
        out[f"{mp}.value"] = val
    return out


def predict_gbdt_member_probs(
    arrays: dict[str, np.ndarray], member_prefix: str, x: np.ndarray
) -> np.ndarray:
    """Vectorized pure-NumPy evaluation of a single packed GBDT member on ``x: [N, F]``."""
    n_rows = x.shape[0]
    if n_rows == 0:
        return np.empty((0,), dtype=np.float32)

    xf = np.asarray(x, dtype=np.float32)
    baseline = float(arrays[f"{member_prefix}.baseline"][0])
    max_depth = int(arrays[f"{member_prefix}.max_depth"][0])
    feat = arrays[f"{member_prefix}.feature_idx"]  # [T, M]
    thr = arrays[f"{member_prefix}.threshold"]     # [T, M]
    left = arrays[f"{member_prefix}.left"]         # [T, M]
    right = arrays[f"{member_prefix}.right"]       # [T, M]
    val = arrays[f"{member_prefix}.value"]         # [T, M]

    n_trees = feat.shape[0]
    tree_ids = np.arange(n_trees, dtype=np.int32)[None, :]  # [1, T]
    row_ids = np.arange(n_rows, dtype=np.int32)[:, None]    # [N, 1]
    idx = np.zeros((n_rows, n_trees), dtype=np.int32)       # [N, T]

    # Clamp negative leaf feature_idx (-1) to 0 for safe vectorized gather;
    # leaves self-loop (left == right == idx) so the branch result is a no-op!
    feat_safe = np.maximum(feat, 0)
    for _ in range(max_depth):
        f = feat_safe[tree_ids, idx]       # [N, T]
        t_val = thr[tree_ids, idx]         # [N, T]
        go_left = xf[row_ids, f] <= t_val  # [N, T]
        idx = np.where(go_left, left[tree_ids, idx], right[tree_ids, idx])

    raw = baseline + np.sum(val[tree_ids, idx], axis=1, dtype=np.float64)
    clipped = np.clip(raw, -30.0, 30.0)
    return (1.0 / (1.0 + np.exp(-clipped))).astype(np.float32)


def predict_gbdt_probs(
    arrays: dict[str, np.ndarray], prefix: str, x: np.ndarray
) -> np.ndarray:
    """Evaluate a packed multi-member GBDT ensemble on ``x: [N, F]``."""
    n_rows = x.shape[0]
    if n_rows == 0:
        return np.empty((0,), dtype=np.float32)
    n_members = int(arrays[f"{prefix}.num_members"][0])
    if n_members == 1:
        return predict_gbdt_member_probs(arrays, f"{prefix}.m0", x)
    acc = np.zeros((n_rows,), dtype=np.float64)
    for m_idx in range(n_members):
        acc += predict_gbdt_member_probs(arrays, f"{prefix}.m{m_idx}", x)
    return (acc / n_members).astype(np.float32)


# ---------------------------------------------------------------------------
# Deterministic feature transforms shared identically by training, Python, & JS
# ---------------------------------------------------------------------------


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
    lo5 = np.maximum(0, idx - 2)
    hi5 = np.minimum(length, idx + 3)
    m5 = ((cs[hi5] - cs[lo5]) / (hi5 - lo5)[:, None]).astype(np.float32)

    lo15 = np.maximum(0, idx - 7)
    hi15 = np.minimum(length, idx + 8)
    m15 = ((cs[hi15] - cs[lo15]) / (hi15 - lo15)[:, None]).astype(np.float32)

    lo31 = np.maximum(0, idx - 15)
    hi31 = np.minimum(length, idx + 16)
    m31 = ((cs[hi31] - cs[lo31]) / (hi31 - lo31)[:, None]).astype(np.float32)

    pf_exp = np.broadcast_to(pf[None, :], (length, pf.shape[0]))
    return np.concatenate((bf, prev1, next1, m5, m15, m31, pf_exp), axis=1).astype(np.float32)


def build_body_pass2_features(
    block_features: np.ndarray, pass1_probs: np.ndarray
) -> np.ndarray:
    """Build ``[L, D_b + 10]`` probability-smoothed sequence features for Body GBDT Pass 2."""
    length, dim = block_features.shape
    if length == 0:
        return np.zeros((0, dim + 10), dtype=np.float32)
    p1 = np.asarray(pass1_probs, dtype=np.float32)
    z = np.zeros((1,), dtype=np.float32)
    prev1 = np.concatenate((z, p1[:-1]))
    next1 = np.concatenate((p1[1:], z))
    prev2 = np.concatenate((z, z, p1[:-2])) if length >= 2 else np.zeros((length,), dtype=np.float32)
    next2 = np.concatenate((p1[2:], z, z)) if length >= 2 else np.zeros((length,), dtype=np.float32)

    cs = np.concatenate(([0.0], np.cumsum(p1, dtype=np.float64)))
    idx = np.arange(length)
    lo5 = np.maximum(0, idx - 2)
    hi5 = np.minimum(length, idx + 3)
    m5 = ((cs[hi5] - cs[lo5]) / (hi5 - lo5)).astype(np.float32)

    lo15 = np.maximum(0, idx - 7)
    hi15 = np.minimum(length, idx + 8)
    m15 = ((cs[hi15] - cs[lo15]) / (hi15 - lo15)).astype(np.float32)

    pref_max = np.maximum.accumulate(p1)
    suff_max = np.maximum.accumulate(p1[::-1])[::-1]
    extra = np.stack(
        (p1, prev1, next1, prev2, next2, m5, m15, pref_max, suff_max, np.minimum(pref_max, suff_max)),
        axis=1,
    ).astype(np.float32)
    return np.concatenate((np.asarray(block_features, dtype=np.float32), extra), axis=1)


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
