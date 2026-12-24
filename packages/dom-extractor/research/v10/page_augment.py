"""Pair storefronts with articles containing controls and price comparisons."""
import json
import random
import sys
from html import escape

rng = random.Random(812)
with open(sys.argv[1]) as stream:
    posts = [
        row["body"].split() for row in map(json.loads, stream)
        if row["article"] and len(row["body"].split()) > 150
    ]
if not posts:
    raise ValueError("Supply training articles with over 150 words")


def snippet(lo, hi):
    return escape(" ".join(rng.choice(posts)[:rng.randint(lo, hi)]))


def button():
    return "<button>" + snippet(1, 4) + "</button>"


def price():
    currency = rng.choice(["$", "€", "£", "¥", "₹"])
    return f"<div>{currency}{rng.randrange(500)}</div>"


def links(n):
    return "".join(f'<a href="/{i}">{snippet(1, 6)}</a>' for i in range(n))


def paragraph():
    return "<p>" + snippet(20, 80) + "</p>"


def emit(html, label):
    print(json.dumps(dict(article=label, html=html, group="augmentation", weight=0.5)))


def header(kind, og):
    meta = f'<meta property="og:type" content="{og}">' if rng.random() < 0.8 else ""
    if kind:
        item = json.dumps({"@type": kind, "name": snippet(5, 12)})
        meta += f'<script type="application/ld+json">{item}</script>'
    return meta


for _ in range(250):
    kind = rng.choice(["Product", "ItemList", "CollectionPage", "Service"])
    og = "product" if kind == "Product" else "website"
    title = "<h1>" + snippet(2, 12) + "</h1>"
    count = rng.randint(5, 30) if kind in ("CollectionPage", "ItemList") else 1
    nav = links(rng.randrange(40))
    cards = "".join(
        "<section><h2>" + links(1) + "</h2>" + paragraph() * rng.randint(0, 2)
        + price() + button() * rng.randint(1, 4) + "</section>"
        for _ in range(count)
    )
    catalog = header(kind if rng.random() < 0.8 else None, og)
    emit(catalog + nav + title + cards, False)

    # Share the heading and navigation across classes. A price or button
    # alone should not be sufficient evidence to reject an article.
    article = header(rng.choice([None, "Article", "BlogPosting"]), rng.choice(["website", "article"]))
    controls = button() * rng.randrange(25)
    body = "".join(
        paragraph() + (price() if rng.random() < 0.4 else "")
        for _ in range(rng.randint(2, 15))
    )
    emit(article + nav + title + controls + body, True)

    # Keep the same paragraphs but change their role to a description
    # on a product detail page. Sample both structured and Open Graph hints.
    product = header(rng.choice(["Product", "ProductGroup"]), "product")
    emit(product + nav + title + price() + controls + body, False)
