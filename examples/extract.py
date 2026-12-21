from pathlib import Path
from webxtract import extract

html = Path(__file__).with_name("article.html").read_text(encoding="utf-8")
article = extract(html, url="https://example.org/blog/batched-writes")

print(
    {
        "title": article.title,
        "authors": article.authors,
        "published_at": article.published_at,
        "body_text": article.body_text,
    }
)
