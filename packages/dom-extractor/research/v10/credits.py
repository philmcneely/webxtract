"""Vary markup around known credits, with uncredited controls."""

import sys, json, random, re, html

rnd = random.Random(104)
for line in open(sys.argv[1]):
    x = json.loads(line)
    if not x.get("author") or not isinstance(x["author"], str) or rnd.random() > 0.45:
        continue
    name = re.sub(r"^\S+@\S+\s*\((.+)\)$", r"\1", x["author"])
    if "@" in name or "://" in name:
        continue
    body = html.escape(" ".join(x["body"].split()[: rnd.randint(4, 42)]))
    author = {"name": name}
    if rnd.random() < 0.5:
        author["@type"] = "Person"
    credit = rnd.choice(
        [
            f'<meta name="author" content="{html.escape(name)}">',
            f'<a rel="author">{html.escape(name)}</a>',
            '<script type="application/ld+json">'
            + json.dumps({"@type": "Article", "author": author})
            + "</script>",
        ]
    )
    if rnd.random() < 0.2:
        name = None
        credit = ""
    print(
        json.dumps(
            dict(
                html=f"{credit}<article><p>{body}</p></article>",
                source="synthetic",
                author=name,
            )
        )
    )
