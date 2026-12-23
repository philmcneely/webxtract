"""Construct short, self-contained documents and mixed feeds from training text."""

from html import escape
from random import Random
import json, sys

rng = Random(104)
pick = rng.choice
for line in open(sys.argv[1]):
    x = json.loads(line)
    text = x["body"].split()
    if len(text) < 12:
        continue
    text = list(map(escape, text[:240]))
    k = rng.randint(1, 9)
    pieces = []
    target = []
    for i in range(k):
        if not text:
            break
        l = rng.randint(1, 21)
        words = " ".join(text[:l])
        text = text[l:]
        kind = pick(
            [
                "p",
                "span",
                "h2",
                "li",
                "pre",
                "td",
                "blockquote",
                "figcaption",
                "div",
                "a",
                "strong",
                "code",
                "em",
            ]
        )
        child = f"<{kind}>{words}</{kind}>"
        if kind == "li":
            child = "<ul>" + child + "</ul>"
        if kind == "td":
            child = "<table><tr>" + child + "</tr></table>"
        if kind == "figcaption":
            child = '<figure><img src="photo.png">' + child + "</figure>"
        pieces.append(child)
        target.append(words)
    wrap = pick(["article", "main", "section", "div", "div", "blockquote"])
    value = "".join(pieces)
    name = pick(
        ["post-text", "content", "richText", "main", "article-body", "message", ""]
    )
    markup = f'<{wrap} class="{name}">{value}</{wrap}>'
    title = ""
    mixed = bool(text and rng.random() < 0.5)
    if mixed:
        # Add distracting siblings drawn from disjoint spans.
        label = pick(
            [
                "recent",
                "related",
                "discussion",
                "recommendation",
                "teaser",
                "promo",
                "response",
                "",
            ]
        )
        distract = (
            f'<div class="{label}"><p>{" ".join(text[:rng.randint(4,85)])}</p></div>'
        )
        if rng.random() < 0.5:
            markup += distract
        else:
            markup = distract + markup
        if rng.random() < 0.5:
            title = "<title>" + target[0] + "</title>"
    if rng.random() < 0.5:
        markup = "<body>" + markup + "</body>"
    print(
        json.dumps(
            dict(
                html=title + markup,
                body=" ".join(target),
                source="fragment",
                intact=not mixed,
            )
        )
    )
