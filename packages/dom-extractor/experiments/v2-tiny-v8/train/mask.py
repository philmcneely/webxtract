"""Training-only counterfactuals. Remove the credited person and verify removal.
Never put these examples in the evaluation partition or use their bodies as labels."""

import json, gzip, hashlib, re, sys, unicodedata
from pathlib import Path
from lxml import html

root = Path(sys.argv[1])


def norm(s):
    return " ".join(re.findall(r"[^\W_]+", unicodedata.normalize("NFKD", s).casefold()))


def make(r):
    a = r["author"]
    if not a:
        return
    if isinstance(a, list):
        if len(a) != 1:
            return
        a = a[0]
    k = norm(a)
    if not 2 <= len(k.split()) <= 4 or not re.fullmatch(r"[\w. ’'-]+", a):
        return
    path = root / r["path"]
    b = path.read_bytes()
    if path.suffix == ".gz":
        b = gzip.decompress(b)
    doc = html.fromstring(b, parser=html.HTMLParser(encoding="utf-8", no_network=True))

    def drop(n):
        if n.getparent() is not None:
            n.drop_tree()

    # Clear byline metadata only. Retain the rest of the page and its distractors.
    for n in doc.xpath('//meta[@content]|//script|//link[@rel="author"]'):
        if (
            n.tag == "link"
            or n.tag == "script"
            and (
                "ld+json" in (n.get("type") or "")
                or a.casefold() in (n.text or "").casefold()
            )
            or n.tag == "meta"
            and (
                k in norm(n.get("content", ""))
                or "author" in (n.get("name", "") + n.get("property", "")).lower()
            )
        ):
            drop(n)
    removed = 0
    for n in doc.xpath(
        "//*[self::a or self::div or self::span or self::p or self::strong or self::h2 or self::h3 or self::address or self::li or self::small or self::em or self::b]"
    )[::-1]:
        if n.getparent() is None:
            continue
        t = n.text_content().strip()
        if len(t) > 110 or k not in norm(t):
            continue
        h = n
        for par in n.iterancestors():
            if (
                par.tag in ("article", "body", "main", "section", "html")
                or len(par.text_content().strip()) > 150
            ):
                break
            if re.search(
                "byline|author|contributor",
                " ".join([par.get("class", ""), par.get("id", "")]),
                re.I,
            ):
                h = par
        drop(h)
        removed += 1
    if removed and k not in norm(doc.text_content()):
        return html.tostring(doc, encoding="utf-8")


rows = json.loads((root / "train.json").read_text())
out = []
(root / "masked").mkdir(exist_ok=True)
for r in sorted(rows, key=lambda v: hashlib.sha256(v["id"].encode()).digest()):
    if len(out) >= 500:
        break
    if r["type"] != "article" or not r.get("body") or len(r["body"]) < 600:
        continue
    raw = make(r)
    if not raw:
        continue
    p = "masked/%04d.html.gz" % len(out)
    (root / p).write_bytes(gzip.compress(raw, compresslevel=2, mtime=0))
    out.append(
        dict(
            id="mask-" + r["id"],
            parent=r["id"],
            site=r["site"],
            url=r["url"],
            path=p,
            sha256=hashlib.sha256(raw).hexdigest(),
            author=[],
            src="counterfactual",
            type="article",
        )
    )
(root / "augment.json").write_text(json.dumps(out))
print("masked", len(out))
