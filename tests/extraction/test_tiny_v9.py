"""End-to-end tests for the Python Tiny v9 runtime."""

from __future__ import annotations

from pathlib import Path

import pytest

from webxtract import ExtractError, extract, extract_many, model_version
from webxtract._prune import trim_page

TITLE = "Using a queue to distribute work across many machines"
BODY = "".join(
    f"<p>In experiment {i} each worker takes a message off the queue and processes it. "
    "We can control the number of jobs in flight by adjusting the number of available workers.</p>"
    for i in range(10)
)
REPO_ROOT = Path(__file__).resolve().parents[2]


def test_rejects_invalid_or_oversized_inputs() -> None:
    for bad in ("", None, "https://example.com", "<html>" + "a" * 10_485_760):
        with pytest.raises(ExtractError):
            extract(bad)  # type: ignore[arg-type]


@pytest.mark.parametrize("name", [None, "Tae Kim"])
def test_extracts_article_with_and_without_credit(name: str | None) -> None:
    meta_author = f'<meta name="author" content="{name}">' if name else ""
    byline = f'<p class="byline">By <a rel="author">{name}</a></p>' if name else ""
    html = (
        f"<html><head><title>{TITLE}</title>{meta_author}</head>"
        f"<body><article><h1>{TITLE}</h1>{byline}"
        f'<time datetime="2025-04-10">April 10, 2025</time>{BODY}'
        "</article><footer>Post on LinkedIn</footer></body></html>"
    )
    result = extract(html, url="https://example.com/blog/distributing-work")
    assert result.is_article is True
    assert result.title == TITLE
    assert result.published_at == "2025-04-10"
    assert result.authors == ([name] if name else [])
    assert result.body_text is not None
    assert "experiment 9" in result.body_text
    assert "LinkedIn" not in result.body_text


@pytest.mark.parametrize("separator", ["paragraphs", "breaks"])
def test_recovers_prose_from_one_row_layout_table(separator: str) -> None:
    prose = (
        BODY
        if separator == "paragraphs"
        else "<font>September 2026<br><br>"
        + BODY.replace("</p><p>", "<br> \n <br>")[3:-4]
        + "</font>"
    )
    html = (
        f"<html><head><title>{TITLE}</title></head><body>"
        f'<table><tr><td><a href="/">Home</a></td>'
        f'<td><img alt="{TITLE}">{prose}</td></tr></table></body></html>'
    )
    r = extract(html, url="https://example.org/essay.html")
    assert r.is_article is True
    assert r.title == TITLE
    assert len(r.body_block_ids) == 10
    assert r.body_text == BODY.replace("</p><p>", "\n\n")[3:-4]


@pytest.mark.parametrize("workers", [1, 2])
def test_extract_many_handles_mixed_valid_and_invalid_pages(workers: int) -> None:
    html = (REPO_ROOT / "examples" / "article.html").read_text(encoding="utf-8")
    url = "https://example.org/blog/batched-writes"
    single = extract(html, url=url)
    batch = extract_many(
        [{"html": html, "url": url}, "not html", {"html": ""}],
        workers=workers,
    )
    assert batch["model_version"] == model_version
    assert len(batch["results"]) == 3
    assert batch["results"][0]["status"] == "ok"
    assert batch["results"][0]["result"] == single
    assert batch["results"][0]["result"].title == "Why we batched our writes"
    assert batch["results"][0]["result"].authors == ["Tae Kim"]
    assert batch["results"][1]["status"] == "error"
    assert batch["results"][1]["error"]["code"] == "parseError"
    assert batch["results"][2]["status"] == "error"


def test_trim_page_skips_chrome_and_keeps_article_and_jsonld() -> None:
    raw = (
        '<script>const a="<nav>"</script>'
        '<script type="application/ld+json">{}</script>'
        "<nav><nav>submenu</nav>bar</nav>"
        "<form><article>story</article></form>"
        '<footer class="byline">Writer</footer>'
    )
    kept = trim_page(raw)
    assert "submenu" not in kept and "const a" not in kept
    for word in ("ld+json", "story", "Writer"):
        assert word in kept
    assert trim_page("<aside>no closing tag") == "<aside>no closing tag"


def test_react_streamed_sections_restored_in_order() -> None:
    html = (
        '<main><template id="B:1"></template></main>'
        '<div hidden id="S:1"><h1>Title</h1><template id="P:4"></template></div>'
        '<script>throw Error();$RC("B:1","S:1")</script>'
        '<div hidden="" id="S:2"><div><p>Body</p></div></div>'
        '<script>$RS("S:2","P:4")</script><div hidden>Unrelated</div>'
    )
    assert (
        trim_page(html)
        == "<main><h1>Title</h1><div><p>Body</p></div></main><div hidden>Unrelated</div>"
    )


def test_ignore_unmatched_unclosed_unconfirmed_streamed_segments() -> None:
    source = '<template id="P:1"></template><div hidden id="S:1">Text'
    assert trim_page(source + "</div>") == source + "</div>"
    assert trim_page(source + '<script>$RS("S:1","P:1")</script>') == source
    assert trim_page(source + '</div><script>$RS("S:1","P:3")</script>') == source + "</div>"


def test_packaged_extractor_recovers_streamed_prose_and_entities() -> None:
    text = BODY.replace("experiment 2", "experiment 2 &copy; &euro;")
    html = (
        f'<article><h1>{TITLE}</h1><template id="P:1"></template></article>'
        f'<div hidden id="S:1">{text}</div><script>$RS("S:1","P:1")</script>'
    )
    result = extract(html)
    assert result.is_article is True
    assert result.body_text is not None
    assert "experiment 2 © €" in result.body_text
    assert "experiment 9" in result.body_text


def test_japanese_unspaced_story_survives_page_gate() -> None:
    paragraph = (
        "東京の公園では今朝から地域の住民が集まり、新しい遊歩道に沿って木を植えました。"
        "子どもたちは苗木の育て方を学び、来年の春にも観察を続ける予定です。"
    )
    paragraphs = "".join(f"<p>第{i + 1}回の活動です。{paragraph}</p>" for i in range(6))
    heading = "地域の公園で住民が植樹"
    result = extract(
        f'<html lang="ja"><head><title>{heading}</title></head><body>'
        f"<article><h1>{heading}</h1>{paragraphs}</article></body></html>"
    )
    assert result.is_article is True
    assert result.body_text is not None
    assert f"第1回の活動です。{paragraph}" in result.body_text
    assert f"第6回の活動です。{paragraph}" in result.body_text


def test_brief_article_keeps_ending_and_omits_nav() -> None:
    lead = "Servers distribute jobs across a queue. Each worker runs one job and records the outcome."
    end = "An independent monitor retries work if a machine stops responding before its deadline."
    html = (
        f"<html><head><title>{TITLE}</title></head><body>"
        f"<article><h1>{TITLE}</h1><p>{lead}</p><p>{end}</p></article>"
        "<nav><a href='/more'>Read more stories</a></nav></body></html>"
    )
    result = extract(html)
    assert result.body_text is not None
    assert lead in result.body_text
    assert result.body_text.endswith(end)


def test_nested_banner_and_quoted_email_do_not_hide_essay_or_date_it() -> None:
    html = (
        f"<head><title>{TITLE}</title></head><body>"
        "<table><tr><td><img></td><td><table><tr><td><font>"
        '<table><tr><td><img>Apply for <a href="/signup">startup funding</a></td></tr></table>'
        f'<p>March 2011<br><br>{BODY.replace("</p><p>", "<br><br>")[3:-4]}</p>'
        "<pre>From: Alice\nDate: Fri, Jan 23, 2009\nAn earlier note that belongs in the essay.</pre>"
        "</font></td></tr></table></td></tr></table></body>"
    )
    r = extract(html)
    assert r.is_article is True
    assert r.title == TITLE
    assert r.published_at is None
    assert r.body_text is not None
    assert "startup funding" not in r.body_text
    assert "March 2011" not in r.body_text
    assert "experiment 0" in r.body_text
    assert "experiment 9" in r.body_text
    assert "An earlier note" in r.body_text
