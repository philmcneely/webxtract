"""Fit candidate rankers, mine mistakes and learn whether the page carries a credit."""

from common import *
from sklearn.model_selection import GroupKFold


def dataset(root, split):
    result = []
    for r, m, b, p, g, a in rows(root, split):
        targets = keys(r["author"])
        names = m["names"]
        gold = np.array([key(t[0]) in targets for t in names], bool)
        if len(a):
            z = np.column_stack(
                [
                    a,
                    a - a.mean(0, dtype="d"),
                    a - a.max(0),
                    np.full(len(a), len(a)),
                    np.full(len(a), len(a) == 1),
                ]
            ).astype("f")
        else:
            z = np.empty((0, 242), "f")
        result.append(
            dict(
                site=r["site"],
                x=z,
                n=len(a),
                names=names,
                gold=gold,
                positive=bool(targets),
                id=r["id"],
                target=targets,
                src=r["src"],
                kind=r["type"],
                old=keys(m["oldA"]),
            )
        )
    return result


def second(rows, probs):
    z = []
    u = []
    j = 0
    for r in rows:
        n = r["n"]
        p = probs[j : j + n].astype("f")
        j += n
        if not n:
            u.append(np.zeros(166))
            continue
        feats = r["x"][:, :80]
        best = int(p.argmax())
        mx = p[best]
        sec = sorted(p)[-2] if n > 1 else 0
        u.append(
            np.r_[
                feats[best],
                feats.max(0),
                mx,
                sec,
                mx - sec,
                n,
                np.sum(p >= 0.5),
                np.mean(p),
            ]
        )
        vis = max([0] + list(p[(feats[:, 0] > 0.5) & (feats[:, 52] < 0.5)]))
        # Match inference.js, including shared and adjacent block competitors.
        blocks = [set(t[3]) for t in r["names"]]
        for i, (v, ids) in enumerate(zip(p, blocks)):
            same = near = 0
            if ids:
                nearby = {b + d for b in ids for d in (-2, -1, 0, 1, 2)}
                for k, other in enumerate(blocks):
                    if i == k:
                        continue
                    if ids & other:
                        same = max(same, p[k])
                    if nearby & other:
                        near = max(near, p[k])
            z.append(
                [
                    *feats[i],
                    v,
                    mx,
                    v - mx,
                    float(v >= mx - 1e-6),
                    v - sec,
                    vis,
                    (p >= 0.5).sum(),
                    same,
                    near,
                    (p > v).sum() / max(1, n - 1),
                ]
            )
    assert len(probs) == j
    return np.array(z, "f"), np.array(u, "f")


def learn(root, tag, masked=True, mine=True):
    train = dataset(root, "train")
    if masked:
        train += dataset(root, "augment")
    test = dataset(root, "valid")
    for l in [train, test]:
        print(
            "byline coverage",
            len(l),
            "positive",
            sum(r["positive"] for r in l),
            "candidate found",
            sum(any(r["gold"]) for r in l),
            "v7 correct",
            sum(r["old"] == r["target"] for r in l),
            flush=True,
        )
    x = np.vstack([r["x"] for r in train])
    y = np.concatenate([r["gold"] for r in train])
    s = np.array([r["site"] for r in train for _ in r["names"]])
    counts = collections.Counter(r["site"] for r in train)
    rw = np.array(
        [
            counts[r["site"]] ** (-0.28)
            * (
                0.38
                if r["src"] == "counterfactual"
                else 0.6
                if r["kind"] == "documentation"
                else 1
            )
            for r in train
        ]
    )
    w = np.repeat(rw, [r["n"] for r in train])
    w *= np.where(y, 1.7, 1)
    hard = np.array(
        [
            not g and (k or p > 0.65)
            for r in train
            for g, (_, p, k, _) in zip(r["gold"], r["names"])
        ]
    )
    if mine:
        w *= np.where(hard, 1.6, 1.0)
    params = (78, 13, 10, 0.132, 0.86)
    oof = np.zeros(len(x))
    for tr, va in GroupKFold(5).split(x, y, s):
        m = fit(x[tr], y[tr], w[tr], *params)
        oof[va] = m.predict_proba(x[va])[:, 1]
    difficult = (~y) & (oof >= 0.35)
    print(
        "candidates",
        len(x),
        "positive",
        y.sum(),
        "v7 hard",
        hard.sum(),
        "oof hard",
        difficult.sum(),
        "union",
        np.sum(hard | difficult),
        "absent pages",
        sum(not r["positive"] for r in train),
        flush=True,
    )
    if mine:
        w *= np.where(difficult, 1.45, 1)
    a = fit(x, y, w, *params)
    z, u = second(train, oof)
    b = fit(z, y, w, 46, 9, 14, 0.116)
    present = np.array([r["positive"] for r in train])
    c = fit(u, present, rw, 42, 7, 13, 0.116)
    for k, m in zip(("rank", "rerank", "presence"), (a, b, c)):
        save(tag + k, m)
    px = a.predict_proba(np.vstack([r["x"] for r in test]))[:, 1]
    zt, ut = second(test, px)
    py = b.predict_proba(zt)[:, 1]
    pu = c.predict_proba(ut)[:, 1]
    np.savez(D / (tag + ".npz"), x=px, y=py, u=pu)
    details = []
    j = 0
    for i, r in enumerate(test):
        n = r["n"]
        details.append(
            dict(
                id=r["id"],
                present=round(pu[i], 3),
                target=list(r["target"]),
                old=list(r["old"]),
                pred=[
                    [name, round(px[j + k], 3), round(py[j + k], 3)]
                    for k, (name, *_) in enumerate(r["names"])
                    if max(px[j + k], py[j + k]) > 0.12
                ],
            )
        )
        j += n
    (D / (tag + ".json")).write_text(json.dumps(details, ensure_ascii=False))
    for mix in [0, 0.45, 1]:
        scores = {}
        for cut in [0.28, 0.36, 0.44, 0.5, 0.58, 0.65]:
            for gate in [0, 0.28, 0.45, 0.55, 0.65]:
                j = 0
                result = []
                for i, r in enumerate(test):
                    pred = {
                        key(name)
                        for k, (name, *_) in enumerate(r["names"])
                        if pu[i] >= gate
                        and px[j + k] * mix + py[j + k] * (1 - mix) >= cut
                    }
                    j += r["n"]
                    result.append((pred == r["target"], not r["positive"] and not pred))
                scores[(cut, gate)] = list(map(sum, zip(*result)))
        print(
            mix,
            sorted(scores.items(), key=lambda x: x[1], reverse=True)[:2],
            scores[0.5, 0],
            scores[0.5, 0.45],
            flush=True,
        )


if __name__ == "__main__":
    learn(
        sys.argv[1],
        sys.argv[2],
        masked="--real-only" not in sys.argv,
        mine="--no-mining" not in sys.argv,
    )
