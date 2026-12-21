"""Train from archived block IDs or align reference text to DOM blocks."""

from common import *


def tok(s):
    return re.findall(r"[^\W_]+", unicodedata.normalize("NFKC", s).lower())


def align(ref, blocks):
    # Require consecutive phrase matches for long blocks. A repeated tiny
    # label alone is weak evidence until its neighboring blocks match.
    tokens = tok(ref)
    chunks = {n: set(zip(*(tokens[i:] for i in range(n)))) for n in (1, 2, 3, 4)}
    vals = []
    for _, text, _ in blocks:
        terms = tok(text)
        n = min(4, len(terms))
        if not n:
            vals.append(0)
            continue
        match = sum(s in chunks[n] for s in zip(*(terms[i:] for i in range(n))))
        vals.append(match / (len(terms) - n + 1))
    return np.array(
        [
            v >= 0.60
            and (
                len(b[1]) > 16
                or max(vals[max(i - 2, 0) : i] + vals[i + 1 : i + 3] + [0]) >= 0.75
            )
            for i, (b, v) in enumerate(zip(blocks, vals))
        ]
    )


def features(b, p, g):
    n = len(b)
    e = np.arange(n)
    blocks = [b, np.roll(b, 1, 0), np.roll(b, -1, 0)]
    blocks[1][0] = 0
    blocks[2][-1] = 0
    cs = np.vstack([np.zeros(69), np.cumsum(b, axis=0, dtype="d")])
    for k in (2, 7, 15):
        l = np.maximum(0, e - k)
        r = np.minimum(n, e + k + 1)
        blocks.append(((cs[r] - cs[l]) / (r - l)[:, None]).astype("f"))
    return np.hstack([*blocks, np.tile(p, (n, 1)), g])


def make(root, split):
    stats = collections.defaultdict(list)
    rng = np.random.default_rng(814)
    yy = []
    ww = []
    meta = []
    with open(D / (split + ".body.f32"), "wb") as file:
        for r, m, b, p, g, a in rows(root, split):
            if not len(b):
                continue
            blocks = m["blocks"]
            ref = r["body"]
            ids = set(r.get("keep", []))
            target = (
                np.array([v[0] in ids for v in blocks]) if ids else align(ref, blocks)
            )

            def f(idx):
                return token_f1(ref, " ".join(blocks[i][1] for i in idx))

            oracle = f(np.flatnonzero(target))
            old = f(m["kept"])
            stats[r["src"]].append([oracle, old, oracle >= 0.9, old >= 0.9])
            if split == "train" and oracle < 0.42:
                continue
            z = features(b, p, g)
            probs = np.array([x[2] for x in blocks])
            words = np.array([len(t[1].split()) for t in blocks])
            # Emphasize mistakes and paragraphs with a measurable effect on page F1.
            weight = (np.clip(words, 2, 75) / 12) ** 0.4
            weight *= 1 + 0.40 * ((probs > 0.55) != target)
            weight *= min(1.6, (750 / (words[target].sum() + 40)) ** 0.4)
            weight *= 0.65 if ids else 1.35
            if split == "train":
                keep = (
                    target
                    | (probs > 0.05)
                    | (words >= 12)
                    | (rng.random(len(words)) < 0.22)
                )
                z = z[keep]
                target = target[keep]
                weight = weight[keep]
            else:
                meta.append((r["id"], len(z)))
            z.astype("<f4").tofile(file)
            yy.extend(target)
            ww.extend(weight)
    for src, a in stats.items():
        print(
            split,
            src,
            len(a),
            "aligned/v7 avg & pass",
            np.mean(a, 0).round(4),
            flush=True,
        )
    np.savez(D / (split + ".body.npz"), y=yy, w=ww)
    print(split, len(yy), sum(yy), flush=True)


def train(tag, cfg):
    a = np.load(D / "train.body.npz")
    z = np.memmap(D / "train.body.f32", mode="r", dtype="<f4").reshape(-1, 467)
    model = fit(z, a["y"], a["w"], *cfg)
    save(tag, model)
    v = np.memmap(D / "valid.body.f32", mode="r", dtype="<f4").reshape(-1, 467)
    np.save(D / (tag + ".npy"), model.predict_proba(v)[:, 1])


if __name__ == "__main__":
    if sys.argv[2] == "prepare":
        for s in ("valid", "train"):
            make(sys.argv[1], s)
    else:
        settings = {
            "bodyA": (115, 20, 24, 0.122, 0.75),
            "bodyB": (145, 16, 20, 0.122, 0.6),
            "bodyC": (115, 25, 20, 0.14, 0.85),
        }
        train(sys.argv[2], settings[sys.argv[2]])
