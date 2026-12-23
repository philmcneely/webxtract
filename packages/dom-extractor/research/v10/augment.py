from html import escape
from random import Random
import json, sys

r = Random(104)
pick = r.choice
for line in open(sys.argv[1]):
    x = json.loads(line)
    text = x["body"].split()
    if len(text) < 80:
        continue
    for form in range(3):
        k = r.randint(1, 7) if form != 1 else 1
        data = []
        content = []
        pos = 0
        for i in range(k):
            words = " ".join(
                text[pos : pos + (r.randint(1, 22) if form == 1 else r.randint(3, 85))]
            )
            if not words:
                break
            pos += len(words.split())
            tag = pick(["p", "p", "p", "div", "span", "pre", "h2", "li", "blockquote"])
            data.append(f"<{tag}>{escape(words)}</{tag}>")
            content.append(words)
        target = " ".join(content)
        tag = pick(["section", "div", "div", "div", "div", "article"])
        key = pick(["id", "class", "data-testid", "class"])
        joiner = pick(["-", "_", "__", " ", ""])
        label = joiner.join(
            [
                pick(
                    [
                        "news",
                        "post",
                        "story",
                        "entry",
                        "article",
                        "message",
                        "comment",
                        "document",
                        "main",
                        "",
                    ]
                ),
                pick(["body", "content", "richText", "text", "prose", "markdown"]),
            ]
        )
        attr = f'{key}="{label}"'
        prefix = escape(" ".join(text[-70:-54]))
        suffix = escape(" ".join(text[-54:]))
        title = f"<title>{escape(target[:80])}</title>"
        head = f"<h1>{prefix}</h1>"
        more = f'<div class="{pick(["related","feedback","responses","recommend","notes",""])}"><p>{suffix}</p></div>'
        if form == 0:
            title = pick([title, ""])
            head = pick(["", head])
            more = pick(["", more])
        if form == 1:
            # Vary sibling order and length independently of which post is primary.
            pieces = []
            alt = escape(" ".join(text[-r.randint(1, 70) :]))
            ident = pick(["permalink", "primary", "detail", "featured", ""])
            if ident and r.random() < 0.65:
                title = ""
            else:
                title = f"<title>{escape(target)} | {prefix}</title>"

            def item(label, marked, snippet):
                host = pick(["div", "section", "article"])
                return f'<{host} class="{label}"><{tag} {attr} {marked}><p>{snippet}</p></{tag}></{host}>'

            pieces.append(item(ident, "data-label=1", escape(target)))
            for i in range(r.randint(1, 5)):
                pieces.append(
                    item(pick(["", "list", "item", "card", "recent"]), "", alt)
                )
            r.shuffle(pieces)
            html = title + "<body>" + "".join(pieces) + "</body>"
        else:
            hidden = form == 2 and r.random() < 0.4
            if hidden:
                attr = "hidden"
                data.insert(0, "<h1>" + escape(content[0]) + "</h1>")
                target = content[0] + " " + target
                more = ""
            if form == 0 and r.random() < 0.6:
                title = ""
            wrap = pick(["main", "body", "article", "div"])
            html = f'{title}<{wrap}>{head}<{tag} {attr} data-label="1">{"".join(data)}</{tag}>{more}</{wrap}>'
        print(json.dumps(dict(html=html, body=target, source="scope")))
