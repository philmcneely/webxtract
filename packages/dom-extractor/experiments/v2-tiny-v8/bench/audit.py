"""Review signals in the saved HTML independently of extractor predictions."""

from lxml import html
import sys, gzip, json, re
from pathlib import Path

root = Path(sys.argv[1])


def evidence(p):
    raw = p.read_bytes()
    if p.suffix == ".gz":
        raw = gzip.decompress(raw)
    tree = html.fromstring(
        raw, parser=html.HTMLParser(no_network=True, encoding="utf8")
    )
    out = []
    seen = set()

    def add(kind, text):
        s = " ".join(str(text or "").split())
        if 1 < len(s) <= 180 and s not in seen:
            seen.add(s)
            out.append([kind, s])

    def visit(o):
        if isinstance(o, dict):
            if "author" in o and any(
                t in str(o.get("@type", "")).lower()
                for t in ["article", "post", "report"]
            ):
                for a in (
                    o["author"] if isinstance(o["author"], list) else [o["author"]]
                ):
                    add("JSON-LD", a.get("name") if isinstance(a, dict) else a)
            if "@graph" in o:
                visit(o["@graph"])
        elif isinstance(o, list):
            for obj in o:
                visit(obj)

    for node in tree.xpath('//script[contains(@type,"ld+json")]'):
        try:
            visit(json.loads(node.text or ""))
        except (ValueError, TypeError):
            pass
    for node in tree.xpath("//meta[@content]"):
        if "author" in (node.get("name", "") + " " + node.get("property", "")).lower():
            add("meta", node.get("content"))
    for node in tree.xpath("//script|//style|//template|//noscript"):
        node.drop_tree()
    for node in tree.xpath(
        '//body//*[not(self::link) and (@rel="author" or @itemprop="author" or contains(@class,"byline") or contains(@class,"author"))]'
    ):
        add("byline element", node.text_content())
    for node in tree.xpath(
        "//body//*[self::p or self::span or self::div or self::a or self::strong or self::h4]"
    ):
        if re.match(r"^\s*(?:by|written by|posted by)\s", node.text or "", re.I):
            add("by phrase", node.text_content())
    return out[:8]


records = json.loads((root / "blind.json").read_bytes())
data = [evidence(root / r["path"]) for r in records]
Path("results/evidence.json").write_text(json.dumps(data))
