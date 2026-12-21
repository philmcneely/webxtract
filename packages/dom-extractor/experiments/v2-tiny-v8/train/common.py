"""Shared data layout and compact preorder ensemble format."""

import json, sys, struct, gzip, collections, re, unicodedata
from pathlib import Path
import numpy as np
from sklearn.ensemble import HistGradientBoostingClassifier
from eng_universe.extraction.v2.author_text import normalize_author_key as key
from eng_universe.extraction.v2.candidates import token_f1

D = Path("fit")


def fit(x, y, w, it, leaves, ml, rate, frac=1.0):
    return HistGradientBoostingClassifier(
        max_iter=it,
        max_leaf_nodes=leaves,
        min_samples_leaf=ml,
        learning_rate=rate,
        max_features=frac,
        l2_regularization=0.6,
        early_stopping=False,
        random_state=42,
        max_bins=127,
    ).fit(x, y, sample_weight=w / w.mean())


def names(a):
    if isinstance(a, list):
        return a
    if not a:
        return []
    return [
        n.strip()
        for n in re.split(r"\s*(?:;|,|\||\s+and\s+|\s+&\s+)\s*", a, flags=re.I)
        if n.strip()
    ]


def keys(a):
    return {key(n) for n in names(a) if key(n)}


def rows(root, split):
    if split not in ("train", "valid", "augment"):
        raise ValueError(split)
    data = json.load(open(Path(root) / (split + ".json")))
    import os

    if os.environ.get("RETRACE") == "1":
        split = "new-" + split
    buf = np.memmap(D / (split + ".f32"), mode="r", dtype="<f4")
    pos = 0
    with open(D / (split + ".jsonl")) as trace:
        for r, line in zip(data, trace, strict=True):
            m = json.loads(line)
            assert r["id"] == m["id"]
            n = len(m["blocks"])
            na = len(m["names"])
            b = buf[pos : pos + n * 69].reshape(n, 69)
            pos += n * 69
            page = buf[pos : pos + 24]
            pos += 24 if m["body"] else 0
            g = buf[pos : pos + n * 29].reshape(n, 29)
            pos += n * 29
            a = buf[pos : pos + na * 80].reshape(na, 80)
            pos += na * 80
            yield r, m, b, page, g, a
    assert pos == len(buf)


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


def save(k, model):
    raw = pack(model)
    (D / (k + ".bin")).write_bytes(raw)
    print(k, len(raw), len(gzip.compress(raw, compresslevel=9)), flush=True)
