"""Rank bylines twice. Train pass two on held-out-site predictions from pass one."""

import json
import sys

import numpy as np
from sklearn.model_selection import GroupKFold

from fit import WORK, fit, save


def features(x, rows, probs):
    result = []
    j = 0
    for row in rows:
        blocks = [set(b) for b in row["bl"]]
        n = len(blocks)
        if not n:
            continue
        a = probs[j : j + n].astype("f")
        xx = x[j : j + n, :80]
        j += n
        mx = a.max()
        sec = sorted(a)[-2] if n > 1 else 0.0
        visible = max([0] + [v for v, f in zip(a, xx) if f[0] > 0.5 and f[52] < 0.5])
        for i, (v, z) in enumerate(zip(a, blocks)):
            near = same = 0
            for h, q in enumerate(blocks):
                if h != i and z and q:
                    if z & q:
                        same = max(same, a[h])
                    if any(p + d in q for p in z for d in (-2, -1, 0, 1, 2)):
                        near = max(near, a[h])
            result.append(
                [
                    *xx[i],
                    v,
                    mx,
                    v - mx,
                    float(v >= mx - 1e-6),
                    v - sec,
                    visible,
                    (a >= 0.5).sum(),
                    same,
                    near,
                    (a > v).sum() / max(1, n - 1),
                ]
            )
    assert j == len(probs)
    return np.array(result, dtype="f")


def train(stage, indices):
    rows = [
        r
        for r in map(
            json.loads, (WORK / (stage + "-authors.jsonl")).read_text().splitlines()
        )
        if r["article"] and r["keys"] and (r["split"] == "train" or stage == "refit")
    ]
    x = np.vstack([np.array(r["x"], dtype="f").reshape(-1, 242) for r in rows])
    s = np.array([r["site"] for r in rows for k in r["keys"]])
    y = np.array([k in r["gold"] for r in rows for k in r["keys"]])
    configs = json.loads((WORK / "configs.json").read_text())
    for i in indices:
        a, b = configs[i]
        oof = np.zeros(len(y))
        for tr, va in GroupKFold(5).split(x, y, s):
            oof[va] = fit(x[tr], y[tr], s[tr], a).predict_proba(x[va])[:, 1]
        save(stage + "-a" + str(i), fit(x, y, s, a))
        save(stage + "-b" + str(i), fit(features(x, rows, oof), y, s, b))


if __name__ == "__main__":
    train(sys.argv[1], list(map(int, sys.argv[2:])))
