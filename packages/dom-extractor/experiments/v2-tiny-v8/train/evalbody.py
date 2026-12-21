from common import *

data = list(rows(sys.argv[1], "valid"))
for tag in sys.argv[2:]:
    probs = np.load(D / (tag + ".npy"))
    grid = {}
    bad = []
    for cut in [0.22, 0.32, 0.40, 0.47, 0.50, 0.56, 0.62, 0.70, 0.76]:
        j = 0
        fs = []
        for r, m, b, *_ in data:
            a = probs[j : j + len(b)]
            j += len(b)
            t = " ".join(t[1] for p, t in zip(a, m["blocks"]) if p >= cut)
            f = token_f1(r["body"], t)
            if f < 0.9 and cut == 0.5:
                bad.append(
                    [
                        r["id"],
                        round(f, 3),
                        len(t.split()),
                        len(r["body"].split()),
                        r["site"],
                    ]
                )
            fs.append(f)
        grid[cut] = (sum(f >= 0.9 for f in fs), round(np.mean(fs), 4))
    print(tag, grid, bad[:14])
