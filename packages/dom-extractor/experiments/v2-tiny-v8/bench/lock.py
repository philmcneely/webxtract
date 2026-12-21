"""Check split independence before a blind run. Refuse to replace the lock."""

from pathlib import Path
import sys, json, hashlib

root = Path(sys.argv[1])
d = Path("results")
d.mkdir(exist_ok=True)


def digest(p):
    return hashlib.sha256(p.read_bytes()).hexdigest()


for lock in ["plan.sha", "partitions.sha"]:
    for line in (root / lock).read_text().splitlines():
        expected, f = line.split()
        if digest(root / f) != expected:
            raise ValueError(f)


def rows(s):
    return json.loads((root / (s + ".json")).read_bytes())


a = rows("train") + rows("augment")
b = rows("valid")
c = rows("blind")
for key in ("site", "sha256", "bodyhash"):
    x, y, z = ({r[key] for r in l if r.get(key)} for l in [a, b, c])
    if x & y or x & z or y & z or len(c) != len(z) or len(z) != 500:
        raise ValueError(key)
plan = rows("plan")
sites = set(r["site"] for r in c)
assert sites <= set(plan["reserved"]) and not sites & set(plan["prior"])
with (d / "frozen.sha256").open("x") as f:
    for p in [
        Path("tiny.mjs"),
        Path("tiny.bin"),
        Path("../v2-tiny-v7/tiny.mjs"),
        Path("../v2-tiny-v7/tiny.bin"),
        root / "blind.json",
        root / "plan.json",
        *sorted(Path("bench").glob("*.py")),
        *sorted(Path("bench").glob("*.mjs")),
    ]:
        print(digest(p), p, sep="  ", file=f)
with (d / "blind.sha").open("x") as f:
    print(digest(root / "blind.json"), file=f)
