"""Paired percentile intervals, resampling entire publisher groups together."""
import json
import sys
import numpy as np

data = json.load(open(sys.argv[1]))
reference = data["document"]
sites = sorted(reference)
rng = np.random.default_rng(103)
draws = rng.integers(len(sites), size=(10000, len(sites)), dtype=np.int32)
print("| Comparator | Field | Difference (pp) | 95% interval (pp) |")
print("|---|---|---:|---:|")
for key, name in [("v9", "v9 document"), ("defuddle", "Defuddle")]:
    for field in ("title", "author", "date", "body", "all"):
        pairs = []
        for site in sites:
            a, n = reference[site].get(field, [0, 0])
            b, m = data[key][site].get(field, [0, 0])
            assert n == m
            pairs.append([a - b, n])
        values = np.array(pairs, dtype=np.int32)
        delta, count = values.sum(axis=0)
        sampled = values[draws].sum(axis=1)
        lo, hi = np.quantile(100 * sampled[:, 0] / sampled[:, 1], [0.025, 0.975])
        print(f"| {name} | {field} | {100*delta/count:+.2f} | {lo:+.2f} to {hi:+.2f} |")
