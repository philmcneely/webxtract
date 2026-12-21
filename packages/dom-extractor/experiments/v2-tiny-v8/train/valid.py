from common import *

for filename in sys.argv[2:]:
    d = []
    errors = []
    for r, y in zip(
        json.load(open(Path(sys.argv[1]) / "valid.json")),
        json.load(open(filename)),
        strict=True,
    ):
        body = token_f1(r["body"], y["bodyText"])
        a = keys(r["author"]) == keys(y["authors"])
        flags = [
            token_f1(r["title"], y["title"]) >= 0.90,
            a,
            r["date"] == y["publishedAt"],
            body >= 0.90,
        ]
        d.append(flags + [all(flags), body, not r["author"] and a])
        if body < 0.90:
            errors.append(
                (
                    r["id"][-4:],
                    round(body, 3),
                    len((y["bodyText"] or "").split()),
                    len(r["body"].split()),
                )
            )
    print(filename, np.sum(d, 0).round(3), np.mean(d, 0).round(4), errors)
