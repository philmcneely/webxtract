"""Unit tests for V2 candidate harvesting."""

from __future__ import annotations

from eng_universe.extraction.v2.candidates import (
    AUTHOR_FEATURE_DIM,
    build_page_context,
    extract_author_candidates,
    extract_body_features,
    extract_date_candidates,
    extract_title_candidates,
)
from eng_universe.extraction.v2.html_tree import extract_blocks, parse_html
from eng_universe.extraction.v2.metadata import extract_metadata


SAMPLE_HTML = """<!doctype html>
<html>
<head>
  <title>Scaling Distributed Queues | Acme Engineering</title>
  <meta property="og:title" content="Scaling Distributed Queues" />
  <meta property="article:published_time" content="2026-05-14T10:00:00Z" />
  <meta name="author" content="Alice Smith" />
</head>
<body>
  <nav><a href="/">Home</a><a href="/blog">Blog</a></nav>
  <article>
    <h1>Scaling Distributed Queues</h1>
    <div class="byline">By <a href="/authors/alice">Alice Smith</a> and <a href="/authors/bob">Bob Jones</a></div>
    <time datetime="2026-05-14">May 14, 2026</time>
    <p>Distributed queues allow high-throughput services to decouple producers from consumers cleanly across multiple availability zones.</p>
    <pre><code># Keep code comments intact!
def enqueue(job):
    return queue.push(job)
</code></pre>
    <p>When backpressure builds up, bounded batches protect downstream databases from cascading retries and tail-latency spikes.</p>
  </article>
  <footer>Copyright 2026 Acme Corp.</footer>
</body>
</html>
"""


def test_candidate_extractors_on_sample_article() -> None:
    root = parse_html(SAMPLE_HTML)
    blocks = extract_blocks(root)
    meta = extract_metadata(root)
    pctx = build_page_context(root, blocks, meta, url="https://acme.dev/blog/scaling-distributed-queues")

    bi = extract_body_features(root, blocks, meta, page_ctx=pctx)
    ti = extract_title_candidates(root, blocks, meta, page_ctx=pctx)
    di = extract_date_candidates(root, blocks, meta, page_ctx=pctx)
    ai = extract_author_candidates(root, blocks, meta, page_ctx=pctx)

    assert bi.block_features.shape == (len(blocks), 69)
    assert bi.page_features.shape == (24,)
    assert ai.features.shape[1] == AUTHOR_FEATURE_DIM
    assert any(c.text == "Scaling Distributed Queues" for c in ti.candidates)
    assert any(c.iso == "2026-05-14" for c in di.candidates)
    names = {c.name for c in ai.candidates}
    assert "Alice Smith" in names
    assert "Bob Jones" in names
    assert any("Keep code comments intact!" in b.text for b in blocks)
