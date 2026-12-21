"""Unit and parity tests for V2 hashing, candidates, PyTorch models, and pure-NumPy runtime."""

from __future__ import annotations

from pathlib import Path

import numpy as np
import torch

from eng_universe.extraction.v2.candidates import (
    AUTHOR_FEATURE_DIM,
    AUTHOR_STAGE2_FEATURE_DIM,
    attach_stage1_author_features,
    build_page_context,
    extract_author_candidates,
    extract_body_features,
    extract_date_candidates,
    extract_title_candidates,
)
from eng_universe.extraction.v2.html_tree import extract_blocks, parse_html
from eng_universe.extraction.v2.metadata import extract_metadata
from eng_universe.extraction.v2.models import (
    AuthorCandidateClassifier,
    AuthorModelConfig,
    BodyBlockModel,
    BodyModelConfig,
    CandidateRankerConfig,
    CandidateSetRanker,
    count_parameters,
    export_bundle_npz,
)
from eng_universe.extraction.v2.runtime import V2Extractor
from eng_universe.extraction.v2.text_hash import bucket_token, hash_text_tokens


SAMPLE_HTML = """<!doctype html>
<html>
<head>
  <title>Scaling Distributed Queues | Acme Engineering</title>
  <meta property="og:title" content="Scaling Distributed Queues" />
  <meta property="og:type" content="article" />
  <meta property="article:published_time" content="2026-05-14T10:00:00Z" />
  <script type="application/ld+json">
  {
    "@context": "https://schema.org",
    "@type": "BlogPosting",
    "headline": "Scaling Distributed Queues",
    "datePublished": "2026-05-14",
    "author": [
      {"@type": "Person", "name": "Alice Smith"},
      {"@type": "Person", "name": "Bob Jones"}
    ]
  }
  </script>
</head>
<body>
  <nav><a href="/">Home</a> <a href="/blog">Blog</a></nav>
  <main>
    <article>
      <header>
        <h1>Scaling Distributed Queues</h1>
        <div class="byline"><span>By Alice Smith</span><span> and Bob Jones</span></div>
        <time datetime="2026-05-14">May 14, 2026</time>
      </header>
      <p>Distributed queues are the backbone of modern asynchronous architectures at high scale.</p>
      <pre><code><span class="hljs-comment"># Keep code comments intact!</span>
def enqueue(job): return job</code></pre>
      <p>In this post we describe how sharding, backpressure, and lease renewal keep tail latency bounded.</p>
    </article>
  </main>
  <footer>Copyright 2026 Acme Inc.</footer>
</body>
</html>"""


def test_text_hash_determinism_and_range() -> None:
    toks1 = hash_text_tokens("PREVIOUS ARTICLE", num_buckets=2048, max_tokens=16)
    toks2 = hash_text_tokens("PREVIOUS ARTICLE", num_buckets=2048, max_tokens=16)
    assert np.array_equal(toks1, toks2)
    assert toks1.shape == (16,)
    assert int(toks1.min()) >= 0
    assert int(toks1.max()) < 2048
    assert np.any(toks1 > 0)
    assert bucket_token("author", 4096) == bucket_token("author", 4096)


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
    assert any(c.text == "Scaling Distributed Queues" for c in ti.candidates)
    assert any(c.iso == "2026-05-14" for c in di.candidates)
    names = {c.name for c in ai.candidates}
    assert "Alice Smith" in names
    assert "Bob Jones" in names
    # Verify code comments survived block extraction
    assert any("Keep code comments intact!" in b.text for b in blocks)


def test_pytorch_and_pure_numpy_runtime_exact_parity(tmp_path: Path) -> None:
    torch.manual_seed(7)
    root = parse_html(SAMPLE_HTML)
    blocks = extract_blocks(root)
    meta = extract_metadata(root)
    pctx = build_page_context(root, blocks, meta)
    bi = extract_body_features(root, blocks, meta, page_ctx=pctx)
    ti = extract_title_candidates(root, blocks, meta, page_ctx=pctx)
    di = extract_date_candidates(root, blocks, meta, page_ctx=pctx)
    ai = extract_author_candidates(root, blocks, meta, page_ctx=pctx)

    body_model = BodyBlockModel(BodyModelConfig(block_feature_dim=bi.block_features.shape[1], page_feature_dim=bi.page_features.shape[0]))
    title_model = CandidateSetRanker(CandidateRankerConfig(feature_dim=ti.features.shape[1]))
    date_model = CandidateSetRanker(CandidateRankerConfig(feature_dim=di.features.shape[1]))
    author_model = AuthorCandidateClassifier(AuthorModelConfig(feature_dim=ai.features.shape[1]))
    for m in (body_model, title_model, date_model, author_model):
        m.eval()

    total_params = sum(count_parameters(m) for m in (body_model, title_model, date_model, author_model))
    assert total_params < 500_000

    normalizers = {
        "body_block": {"mean": np.zeros(bi.block_features.shape[1], dtype=np.float32), "std": np.ones(bi.block_features.shape[1], dtype=np.float32)},
        "body_page": {"mean": np.zeros(bi.page_features.shape[0], dtype=np.float32), "std": np.ones(bi.page_features.shape[0], dtype=np.float32)},
        "title": {"mean": np.zeros(ti.features.shape[1], dtype=np.float32), "std": np.ones(ti.features.shape[1], dtype=np.float32)},
        "date": {"mean": np.zeros(di.features.shape[1], dtype=np.float32), "std": np.ones(di.features.shape[1], dtype=np.float32)},
        "author": {"mean": np.zeros(ai.features.shape[1], dtype=np.float32), "std": np.ones(ai.features.shape[1], dtype=np.float32)},
    }
    bundle_path = tmp_path / "test_bundle.npz"
    size_bytes = export_bundle_npz(
        bundle_path,
        body_model=body_model,
        title_model=title_model,
        date_model=date_model,
        author_model=author_model,
        normalizers=normalizers,
        thresholds={
            "is_article": 0.5,
            "body_block": 0.5,
            "title_missing": 0.5,
            "date_missing": 0.5,
            "author": 0.5,
            "has_authors": 0.35,
        },
        fp16=False,  # fp32 for strict float parity check
    )
    assert size_bytes < 2_500_000

    rt = V2Extractor(bundle_path)
    np_b_probs, np_a_prob = rt._run_body(bi)
    np_t_probs = rt._run_ranker("title", "title", ti.features, ti.text_tokens)
    np_d_probs = rt._run_ranker("date", "date", di.features, di.context_tokens)
    np_au_probs, np_has_au = rt._run_author(ai)

    with torch.inference_mode():
        pt_b_logits, pt_a_logit = body_model(
            torch.from_numpy(np.clip(bi.block_features, -8, 8)).unsqueeze(0),
            torch.from_numpy(bi.block_text_tokens.astype(np.int64)).unsqueeze(0),
            torch.from_numpy(np.clip(bi.page_features, -8, 8)).unsqueeze(0),
        )
        pt_t_probs = torch.softmax(
            title_model(
                torch.from_numpy(np.clip(ti.features, -8, 8)).unsqueeze(0),
                torch.from_numpy(ti.text_tokens.astype(np.int64)).unsqueeze(0),
            )[0],
            dim=0,
        ).numpy()
        pt_d_probs = torch.softmax(
            date_model(
                torch.from_numpy(np.clip(di.features, -8, 8)).unsqueeze(0),
                torch.from_numpy(di.context_tokens.astype(np.int64)).unsqueeze(0),
            )[0],
            dim=0,
        ).numpy()
        pt_au_logits, pt_has_au_logit = author_model(
            torch.from_numpy(np.clip(ai.features, -8, 8)).unsqueeze(0),
            torch.from_numpy(ai.name_tokens.astype(np.int64)).unsqueeze(0),
            torch.from_numpy(ai.context_tokens.astype(np.int64)).unsqueeze(0),
        )

    assert np.allclose(np_b_probs, torch.sigmoid(pt_b_logits[0]).numpy(), atol=1e-5)
    assert abs(np_a_prob - float(torch.sigmoid(pt_a_logit[0]))) < 1e-5
    assert np.allclose(np_t_probs, pt_t_probs, atol=1e-5)
    assert np.allclose(np_d_probs, pt_d_probs, atol=1e-5)
    assert np.allclose(np_au_probs, torch.sigmoid(pt_au_logits[0]).numpy(), atol=1e-5)
    assert abs(np_has_au - float(torch.sigmoid(pt_has_au_logit[0]))) < 1e-5

    # End-to-end smoke test
    doc = rt.extract(SAMPLE_HTML)
    assert isinstance(doc.is_article, bool)
    assert isinstance(doc.authors, list)


def test_pytorch_and_numpy_ensemble_stage1_parity(tmp_path: Path) -> None:
    torch.manual_seed(13)
    root = parse_html(SAMPLE_HTML)
    blocks = extract_blocks(root)
    meta = extract_metadata(root)
    pctx = build_page_context(root, blocks, meta)
    bi = extract_body_features(root, blocks, meta, page_ctx=pctx)
    ti = extract_title_candidates(root, blocks, meta, page_ctx=pctx)
    di = extract_date_candidates(root, blocks, meta, page_ctx=pctx)
    ai = extract_author_candidates(root, blocks, meta, page_ctx=pctx)
    assert ai.features.shape[1] == AUTHOR_FEATURE_DIM

    body_models = [
        BodyBlockModel(BodyModelConfig(block_feature_dim=bi.block_features.shape[1], page_feature_dim=bi.page_features.shape[0])).eval()
        for _ in range(2)
    ]
    title_models = [CandidateSetRanker(CandidateRankerConfig(feature_dim=ti.features.shape[1])).eval()]
    date_models = [
        CandidateSetRanker(CandidateRankerConfig(feature_dim=di.features.shape[1])).eval()
        for _ in range(2)
    ]
    author_models = [
        AuthorCandidateClassifier(AuthorModelConfig(feature_dim=AUTHOR_STAGE2_FEATURE_DIM)).eval()
        for _ in range(2)
    ]

    normalizers = {
        "body_block": {"mean": np.zeros(bi.block_features.shape[1], dtype=np.float32), "std": np.ones(bi.block_features.shape[1], dtype=np.float32)},
        "body_page": {"mean": np.zeros(bi.page_features.shape[0], dtype=np.float32), "std": np.ones(bi.page_features.shape[0], dtype=np.float32)},
        "title": {"mean": np.zeros(ti.features.shape[1], dtype=np.float32), "std": np.ones(ti.features.shape[1], dtype=np.float32)},
        "date": {"mean": np.zeros(di.features.shape[1], dtype=np.float32), "std": np.ones(di.features.shape[1], dtype=np.float32)},
        "author": {"mean": np.zeros(AUTHOR_STAGE2_FEATURE_DIM, dtype=np.float32), "std": np.ones(AUTHOR_STAGE2_FEATURE_DIM, dtype=np.float32)},
    }
    bundle_path = tmp_path / "test_ens_bundle.npz"
    size_bytes = export_bundle_npz(
        bundle_path,
        body_model=body_models,
        title_model=title_models,
        date_model=date_models,
        author_model=author_models,
        normalizers=normalizers,
        thresholds={
            "is_article": 0.5,
            "body_block": 0.5,
            "title_missing": 0.5,
            "date_missing": 0.5,
            "author": 0.5,
            "has_authors": 0.0,
        },
        fp16=False,
    )
    assert size_bytes < 5_000_000

    rt = V2Extractor(bundle_path)
    assert rt.author_uses_stage1 is True
    assert rt.ensemble_sizes == {"body": 2, "title": 1, "date": 2, "author": 2}

    np_b_probs, np_a_prob = rt._run_body(bi)
    np_t_probs = rt._run_ranker("title", "title", ti.features, ti.text_tokens)
    np_d_probs = rt._run_ranker("date", "date", di.features, di.context_tokens)
    date_blks = di.candidates[0].block_indices if di.candidates else ()
    s2_feats = attach_stage1_author_features(
        ai.features, ai.candidates, np_b_probs, "Scaling Distributed Queues", pctx.best_heading_idx, date_blks
    )
    assert s2_feats.shape == (len(ai.candidates), AUTHOR_STAGE2_FEATURE_DIM)
    np_au_probs, np_has_au = rt._run_author(ai, s2_feats)

    with torch.inference_mode():
        pt_b_probs = np.mean([
            torch.sigmoid(m(
                torch.from_numpy(np.clip(bi.block_features, -8, 8)).unsqueeze(0),
                torch.from_numpy(bi.block_text_tokens.astype(np.int64)).unsqueeze(0),
                torch.from_numpy(np.clip(bi.page_features, -8, 8)).unsqueeze(0),
            )[0][0]).numpy()
            for m in body_models
        ], axis=0)
        pt_a_prob = float(np.mean([
            float(torch.sigmoid(m(
                torch.from_numpy(np.clip(bi.block_features, -8, 8)).unsqueeze(0),
                torch.from_numpy(bi.block_text_tokens.astype(np.int64)).unsqueeze(0),
                torch.from_numpy(np.clip(bi.page_features, -8, 8)).unsqueeze(0),
            )[1][0]))
            for m in body_models
        ]))
        pt_d_probs = np.mean([
            torch.softmax(m(
                torch.from_numpy(np.clip(di.features, -8, 8)).unsqueeze(0),
                torch.from_numpy(di.context_tokens.astype(np.int64)).unsqueeze(0),
            )[0], dim=0).numpy()
            for m in date_models
        ], axis=0)
        pt_au_probs = np.mean([
            torch.sigmoid(m(
                torch.from_numpy(np.clip(s2_feats, -8, 8)).unsqueeze(0),
                torch.from_numpy(ai.name_tokens.astype(np.int64)).unsqueeze(0),
                torch.from_numpy(ai.context_tokens.astype(np.int64)).unsqueeze(0),
            )[0][0]).numpy()
            for m in author_models
        ], axis=0)

    assert np.allclose(np_b_probs, pt_b_probs, atol=1e-5)
    assert abs(np_a_prob - pt_a_prob) < 1e-5
    assert np.allclose(np_d_probs, pt_d_probs, atol=1e-5)
    assert np.allclose(np_au_probs, pt_au_probs, atol=1e-5)
    doc = rt.extract(SAMPLE_HTML)
    assert isinstance(doc.authors, list)


def test_packed_gbdt_exact_sklearn_parity() -> None:
    from sklearn.ensemble import HistGradientBoostingClassifier
    from eng_universe.extraction.v2.gbdt import pack_hist_gbdt, predict_gbdt_probs

    rng = np.random.default_rng(123)
    x = rng.normal(size=(250, 14)).astype(np.float32)
    y = ((x[:, 0] - 0.7 * x[:, 1] + 0.5 * x[:, 2] * x[:, 3]) > 0.1).astype(np.int32)
    clfs = [
        HistGradientBoostingClassifier(max_iter=40, max_depth=4, random_state=s).fit(x, y)
        for s in (1, 2)
    ]
    packed = pack_hist_gbdt(clfs, "demo")
    p_sk = np.mean([c.predict_proba(x)[:, 1] for c in clfs], axis=0).astype(np.float32)
    p_np = predict_gbdt_probs(packed, "demo", x)
    assert np.allclose(p_sk, p_np, atol=1e-5)


def test_default_production_bundle_v2_end_to_end() -> None:
    from eng_universe.extraction.v2.runtime import DEFAULT_V2_BUNDLE
    from webxtract import extract

    if not DEFAULT_V2_BUNDLE.exists():
        import pytest
        pytest.skip("Local V2 model required for the integration test")
    assert DEFAULT_V2_BUNDLE.stat().st_size < 5 * 1024 * 1024

    # 1. Multi-author separate divs + related sidebar noise + real prose
    article_html = """<!doctype html>
    <html>
      <head>
        <title>Scaling Distributed Queues — Acme Engineering</title>
        <meta property="og:type" content="article" />
        <meta property="article:published_time" content="2026-04-15T12:00:00Z" />
      </head>
      <body>
        <nav><a href="/">Home</a><a href="/blog">Blog</a><a href="/careers">Careers</a></nav>
        <main>
          <article>
            <header>
              <h1>Scaling Distributed Queues</h1>
              <div class="authors">
                <div class="author-card"><a href="/authors/ada-lovelace">Ada Lovelace</a><span>Staff Engineer</span></div>
                <div class="author-card"><a href="/authors/grace-hopper">Grace Hopper</a><span>Principal Architect</span></div>
              </div>
              <time datetime="2026-04-15">April 15, 2026</time>
            </header>
            <p>Distributed queues form the backbone of asynchronous pipelines at modern internet scale. Designing them to tolerate network partitions while keeping tail latency low requires careful partitioning.</p>
            <p>In this post we share how our storage team redesigned partition rebalancing, eliminated head-of-line blocking, and cut p99 publish latency by more than sixty percent across three regions.</p>
            <p>Every message batch is written sequentially to an append-only log before replication acknowledgements are collected from quorum followers in adjacent availability zones.</p>
          </article>
          <aside class="related-posts">
            <h2>Related articles</h2>
            <ul>
              <li><a href="/blog/post-1">How we upgraded Postgres 17</a></li>
              <li><a href="/blog/post-2">Zero-downtime TLS rotation</a></li>
              <li><a href="/blog/post-3">Tracing RPCs with eBPF</a></li>
            </ul>
          </aside>
        </main>
        <footer>Copyright 2026 Acme Corp. All rights reserved.</footer>
      </body>
    </html>"""
    res = extract(article_html, url="https://acme.dev/blog/scaling-distributed-queues")
    assert res.is_article is True
    assert res.title == "Scaling Distributed Queues"
    assert res.published_at == "2026-04-15"
    assert set(res.authors) == {"Ada Lovelace", "Grace Hopper"}
    assert res.body_text is not None
    assert "Distributed queues form the backbone" in res.body_text
    assert "Copyright 2026" not in res.body_text
    assert "Zero-downtime TLS rotation" not in res.body_text

    # 2. Comma-delimited multi-author string
    comma_html = article_html.replace(
        '<div class="author-card"><a href="/authors/ada-lovelace">Ada Lovelace</a><span>Staff Engineer</span></div>\n                <div class="author-card"><a href="/authors/grace-hopper">Grace Hopper</a><span>Principal Architect</span></div>',
        '<p class="byline">By Ada Lovelace, Grace Hopper, and Alan Turing</p>',
    )
    res_comma = extract(comma_html, url="https://acme.dev/blog/scaling-distributed-queues")
    assert res_comma.is_article is True
    assert set(res_comma.authors) == {"Ada Lovelace", "Grace Hopper", "Alan Turing"}

    # 3. Listing / index page should be classified as non-article
    listing_html = """<!doctype html>
    <html>
      <head><title>Acme Engineering Blog</title><meta property="og:type" content="website" /></head>
      <body>
        <nav><a href="/">Home</a><a href="/blog">Blog</a><a href="/docs">Docs</a></nav>
        <main>
          <h1>Engineering Blog</h1>
          <div class="post-grid">
            <article class="post-card"><h2><a href="/blog/p1">Post One Title</a></h2><time>2026-04-15</time><a href="/blog/p1">Read more</a></article>
            <article class="post-card"><h2><a href="/blog/p2">Post Two Title</a></h2><time>2026-04-10</time><a href="/blog/p2">Read more</a></article>
            <article class="post-card"><h2><a href="/blog/p3">Post Three Title</a></h2><time>2026-04-05</time><a href="/blog/p3">Read more</a></article>
            <article class="post-card"><h2><a href="/blog/p4">Post Four Title</a></h2><time>2026-04-01</time><a href="/blog/p4">Read more</a></article>
            <article class="post-card"><h2><a href="/blog/p5">Post Five Title</a></h2><time>2026-03-28</time><a href="/blog/p5">Read more</a></article>
            <article class="post-card"><h2><a href="/blog/p6">Post Six Title</a></h2><time>2026-03-20</time><a href="/blog/p6">Read more</a></article>
          </div>
          <nav class="pagination"><a href="/blog?page=1">1</a><a href="/blog?page=2">2</a><a href="/blog?page=3">Next</a></nav>
        </main>
      </body>
    </html>"""
    res_list = extract(listing_html, url="https://acme.dev/blog/")
    assert res_list.is_article is False
    assert res_list.title is None
    assert res_list.authors == []
    assert res_list.published_at is None
    assert res_list.body_text is None

