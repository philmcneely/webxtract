"""Train a per-candidate second opinion from pre-filter selections."""

import json, sys
from pathlib import Path
import numpy as np
from sklearn.linear_model import LogisticRegression
from eng_universe.extraction.v2.author_text import normalize_author_key as key

rows = json.load(open(sys.argv[1]))
X = []
y = []
w = []
# A competing name with independent support is stronger evidence than capitalization.
cols = [
    2,
    3,
    4,
    5,
    7,
    9,
    13,
    16,
    19,
    20,
    24,
    27,
    32,
    33,
    35,
    36,
    40,
    42,
    44,
    46,
    47,
    52,
    53,
    55,
    56,
    57,
    60,
    63,
    65,
    66,
    67,
    69,
    72,
]
for r in rows:
    gold = {key(a) for a in r["authors"]}
    selected = [t for t in r["c"] if t[2]]
    if gold and not any(key(t[0]) in gold for t in selected):
        continue
    for a, p, k, x, b in selected:
        others = [t for t in selected if t[0] != a]
        z = max([t[1] for t in others] + [0])
        X.append(
            [x[j] for j in cols]
            + [
                p,
                p - z,
                int(p >= z),
                int(any(t[3][24] for t in others)),
                int(any(t[3][7] or t[3][2] or t[3][3] for t in others)),
            ]
        )
        y.append(int(key(a) in gold))
        w.append((0.35 if r["group"] == "train" else 1) if y[-1] else 5)
clf = LogisticRegression(C=4, max_iter=2000).fit(X, y, sample_weight=w)
params = [cols, round(float(clf.intercept_[0]), 3), np.round(clf.coef_[0], 3).tolist()]
Path("src/parameters.js").write_text("export default " + json.dumps(params) + "\n")
print(len(X), sum(y), params[1:])
