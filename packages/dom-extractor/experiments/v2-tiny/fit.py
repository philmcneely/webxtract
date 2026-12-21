"""Compact boosted trees. Use training only for selection, then refit on train + validation."""

import collections
import gzip
import json
import re
import struct
import sys
import unicodedata
from pathlib import Path

import numpy as np
from sklearn.ensemble import HistGradientBoostingClassifier

WORK = Path(".work")


def f1(a, b):
    def tokens(x):
        return collections.Counter(
            re.findall(r"[^\W_]+", unicodedata.normalize("NFKC", x or "").lower())
        )

    x, y = tokens(a), tokens(b)
    return 2 * sum((x & y).values()) / max(1, sum(x.values()) + sum(y.values()))


def fit(x, y, sites, config):
    it, leaves, min_leaf, rate, power, positive = config
    hist = collections.Counter(sites)
    counts = np.array([hist[s] for s in sites])
    weights = counts ** (-float(power)) * np.where(y, positive, 1.0)
    return HistGradientBoostingClassifier(
        max_iter=it,
        max_leaf_nodes=leaves,
        min_samples_leaf=min_leaf,
        learning_rate=rate,
        l2_regularization=0.6,
        early_stopping=False,
        random_state=42,
        max_bins=127,
    ).fit(x, y, sample_weight=weights / weights.mean())


def pack(m):
    # Preorder. The high bit signals a leaf. A split packs a 9-bit feature and
    # the upper 22 bits of an IEEE float. Leaves use signed fixed point.
    b = bytearray(
        struct.pack("<fH", float(m._baseline_prediction[0, 0]), len(m._predictors))
    )

    def visit(nodes, i):
        n = nodes[i]
        if n["is_leaf"]:
            q = max(-16384, min(16383, round(float(n["value"]) * 4096)))
            b.extend(struct.pack("<H", 49152 + q))
        else:
            f = int(n["feature_idx"])
            assert f < 512
            u = struct.unpack("<I", struct.pack("<f", n["num_threshold"]))[0] >> 10
            b.extend(struct.pack("<HH", f | ((u >> 16) << 9), u & 65535))
            visit(nodes, int(n["left"]))
            visit(nodes, int(n["right"]))

    for tree in m._predictors:
        visit(tree[0].nodes, 0)
    return b


def save(tag, m):
    b = pack(m)
    (WORK / (tag + ".bin")).write_bytes(b)
    print(tag, len(b), len(gzip.compress(b, compresslevel=9, mtime=0)), flush=True)


base = {
    "article": (30, 5, 7, 0.135, 0, 1),
    "date": (60, 10, 6, 0.135, 0.35, 1),
    "title": (60, 10, 9, 0.13, 0.60, 1),
    "body": (100, 23, 30, 0.135, 0.35, 1),
}
other = {
    "date": (75, 9, 8, 0.12, 0.70, 1.5),
    "title": (80, 12, 8, 0.115, 0.35, 1.5),
    "body": (140, 16, 24, 0.115, 0, 1),
}


def first(split, keys):
    rows = [json.loads(s) for s in (WORK / "index.jsonl").read_text().splitlines()]
    for k in keys:
        d = {"body": 438, "article": 24, "title": 134, "date": 158}[k]
        x = np.fromfile(WORK / (k + ".f32"), dtype="<f4").reshape(-1, d)
        sites = []
        target = []
        mask = []
        for r in rows:
            labels = [r[k]] if k == "article" else r.get(k, [])
            if k == "title":
                labels = [f1(t, r["gold"]) >= 0.90 for t in labels]
            sites.extend([r["site"]] * len(labels))
            target.extend(labels)
            mask.extend([r["split"] == "train" or split == "refit"] * len(labels))
        assert len(x) == len(target)
        x = x[mask]
        y = np.array(target)[mask]
        s = np.array(sites)[mask]
        for i, params in enumerate([base, other]):
            if k in params and (split != "refit" or i == choice[k]):
                save(f"{split}-{k}{i}", fit(x, y, s, params[k]))


if __name__ == "__main__" and sys.argv[1] == "first":
    if sys.argv[2] == "refit":
        choice = json.loads((WORK / "choice.json").read_text())
    first(sys.argv[2], sys.argv[3:] or list(base))
