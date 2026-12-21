"""Run offline on archived pages. Each baseline uses its own environment."""

import json, gzip, hashlib, sys, socket, time
from pathlib import Path


def offline(*args, **kwargs):
    raise OSError("Offline evaluation")


socket.socket.connect = offline
name = sys.argv[2]
if name == "trafilatura":
    import trafilatura

    def extract(html, url):
        raw = trafilatura.extract(
            html,
            url=url,
            output_format="json",
            include_comments=False,
            with_metadata=True,
        )
        a = json.loads(raw) if raw else {}
        return dict(
            title=a.get("title"),
            body=a.get("text"),
            author=a.get("author"),
            date=a.get("date"),
            rejected=not a,
        )
elif name == "newspaper":
    from newspaper import Article

    def extract(html, url):
        a = Article(url=url, fetch_images=False)
        a.download(input_html=html, ignore_read_more=True)
        a.parse()
        return dict(
            title=a.title,
            body=a.text,
            author=a.authors,
            date=a.publish_date.isoformat() if a.publish_date else None,
            rejected=not (a.text or a.title),
        )
else:
    raise ValueError(name)
root = Path(sys.argv[1])


def load(r):
    p = root / r["path"]
    html = gzip.decompress(p.read_bytes()) if p.suffix == ".gz" else p.read_bytes()
    if hashlib.sha256(html).hexdigest() != r["sha256"]:
        raise ValueError("HTML changed")
    return html.decode(errors="replace")


raw = (root / "blind.json").read_bytes()
if hashlib.sha256(raw).hexdigest() != Path("results/blind.sha").read_text().strip():
    raise ValueError("Wrong evaluation set")
for r in json.loads((root / "valid.json").read_bytes())[:10]:
    extract(load(r), r["url"])
out = []
for r in json.loads(raw):
    html = load(r)
    t = time.perf_counter()
    try:
        y = extract(html, r["url"])
    except Exception as e:
        y = dict(error=type(e).__name__)
    out.append(dict(id=r["id"], ms=1000 * (time.perf_counter() - t), **y))
print(name, len(out), sum("error" in r for r in out))
with open("results/" + name + ".json", "x") as f:
    json.dump(out, f)
