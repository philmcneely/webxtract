"""Lock full-feed records without running a parser. Inputs are local snapshots."""

import argparse, html, json, hashlib, re
from collections import defaultdict, Counter
from datetime import date
from pathlib import Path
from urllib.parse import urlsplit


def digest(s):
    return hashlib.sha256(s.encode()).hexdigest()


def family(url):
    host = urlsplit(url).hostname or ""
    site = ".".join(
        host.split(".")[
            -(3 if host.endswith((".co.uk", ".com.au", ".org.uk")) else 2) :
        ]
    )
    for group in [
        ["google.com", "go.dev", "golang.org", "chromium.org", "web.dev"],
        [
            "substack.com",
            "noahpinion.blog",
            "lennysnewsletter.com",
            "pragmaticengineer.com",
            "experimental-history.com",
            "oneusefulthing.org",
            "astralcodexten.com",
        ],
        ["lesswrong.com", "alignmentforum.org"],
        ["xda-developers.com", "makeuseof.com"],
    ]:
        if site in group:
            return group[0]
    return site


def words(text):
    return re.findall(r"[^\W_]+", text.lower())


class Index:
    def __init__(self):
        self.lookup = defaultdict(list)
        self.sizes = []

    def add(self, body):
        terms = words(body)
        keys = {hash(tuple(terms[i : i + 5])) for i in range(len(terms) - 4)}
        hits = Counter(i for key in keys for i in self.lookup.get(key, ()))
        if any(2 * n >= self.sizes[i] + len(keys) - n for i, n in hits.items()):
            return False
        for key in keys:
            self.lookup[key].append(len(self.sizes))
        self.sizes.append(len(keys))
        return True


def main():
    p = argparse.ArgumentParser(description=__doc__)
    p.add_argument("dest", type=Path)
    p.add_argument("directories", type=Path, nargs="+")
    p.add_argument(
        "--deny", required=True, type=Path, help="One excluded host group per line"
    )
    p.add_argument(
        "--exclude",
        type=Path,
        action="append",
        default=[],
        help="JSONL comparison corpus",
    )
    args = p.parse_args()
    denied = set(args.deny.read_text().splitlines())
    idx = Index()
    seen = set()
    for ref in args.exclude:
        with ref.open() as f:
            for x in map(json.loads, f):
                if x.get("url"):
                    denied.add(family(x["url"]))
                if x.get("body"):
                    idx.add(x["body"])
                if x.get("html"):
                    seen.add(digest(x["html"]))
    files = [f for folder in args.directories for f in folder.glob("*.json")]
    counts = Counter()
    with args.dest.open("x") as out:
        for path in sorted(files, key=lambda p: digest("blind-v10.4|" + p.stem)):
            x = json.loads(path.read_text())
            page = path.with_suffix(".html").read_text(errors="replace")
            group = family(x["url"])
            if not group or group in denied:
                counts["known"] += 1
                continue
            if not x["title"].strip():
                counts["untitled"] += 1
                continue
            sig = {path.stem, digest(page), digest(" ".join(words(x["body"])))}
            if sig & seen or not idx.add(x["body"]):
                counts["duplicate"] += 1
                continue
            seen.update(sig)
            try:
                date.fromisoformat(x["date"])
            except ValueError:
                x["date"] = ""
            x["title"] = html.unescape(x["title"])
            print(
                json.dumps(
                    dict(x, id=path.stem, site=group, html=page), ensure_ascii=False
                ),
                file=out,
            )
            counts["accepted"] += 1
    print(counts, hashlib.sha256(args.dest.read_bytes()).hexdigest())


if __name__ == "__main__":
    main()
