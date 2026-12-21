from fit import WORK, fit, np, save

for k, d, it, leaves, ml in [
    ("article", 24, 30, 5, 7),
    ("date", 158, 60, 10, 6),
    ("title", 134, 60, 10, 8),
    ("body", 438, 105, 23, 30),
]:
    a = np.fromfile(WORK / ("distill-" + k + ".f32"), dtype="<f4")
    xs = []
    ys = []
    pos = 0
    while pos < len(a):
        n = int(a[pos])
        pos += 1
        y = a[pos : pos + n]
        pos += n
        if k == "title":
            z = np.zeros(n)
            z[y.argmax()] = 1
            y = z
        xs.append(a[pos : pos + n * d].reshape(-1, d))
        pos += n * d
        ys.append(y)
    assert pos == len(a)
    x = np.vstack(xs)
    y = np.concatenate(ys)
    save(
        "refit-" + k + "0",
        fit(x, y >= 0.5, ["all"] * len(y), (it, leaves, ml, 0.135, 0, 1)),
    )
