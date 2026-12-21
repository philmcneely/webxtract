import assert from "node:assert/strict";
import test from "node:test";
import { extract, extractMany } from "../src/index.js";

test("V2 extracts multiple authors across separate DOM divs and suppresses sidebar noise", async () => {
  const html = `<!doctype html>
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
  </html>`;

  const res = await extract(html, { url: "https://acme.dev/blog/scaling-distributed-queues" });
  assert.equal(res.isArticle, true);
  assert.equal(res.title, "Scaling Distributed Queues");
  assert.equal(res.publishedAt, "2026-04-15");
  assert.deepEqual([...res.authors].sort(), ["Ada Lovelace", "Grace Hopper"]);
  assert.ok(res.bodyText.includes("Distributed queues form the backbone"));
  assert.ok(!res.bodyText.includes("Copyright 2026"));
  assert.ok(!res.bodyText.includes("Zero-downtime TLS rotation"));
});

test("V2 splits comma-delimited multi-author strings cleanly", async () => {
  const html = `<!doctype html>
  <html>
    <head><meta property="og:type" content="article" /></head>
    <body>
      <main>
        <article>
          <header>
            <h1>Compiler Optimizations for WebAssembly</h1>
            <p class="byline">By Ada Lovelace, Grace Hopper, and Alan Turing</p>
            <time datetime="2026-05-02">May 2, 2026</time>
          </header>
          <p>Ahead-of-time WebAssembly compilation benefits significantly from register allocation passes tuned for linear memory access patterns and tight numeric inner loops.</p>
          <p>By eliminating redundant bounds checks and hoisting invariant base pointers out of hot loops, our compiler achieved substantial throughput gains on real workloads.</p>
          <p>Production telemetry across hundreds of sandboxed worker nodes confirmed lower cold-start latency and reduced peak memory footprint under sustained request bursts.</p>
        </article>
      </main>
    </body>
  </html>`;
  const res = await extract(html);
  assert.equal(res.isArticle, true);
  assert.deepEqual([...res.fields.byline.authors].sort(), ["Ada Lovelace", "Alan Turing", "Grace Hopper"]);
  assert.equal(res.fields.date.iso, "2026-05-02");
});

test("V2 classifies blog index / listing pages as non-articles", async () => {
  const html = `<!doctype html>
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
  </html>`;
  const res = await extract(html, { url: "https://acme.dev/blog/" });
  assert.equal(res.isArticle, false);
  assert.equal(res.title, null);
  assert.deepEqual(res.authors, []);
  assert.equal(res.publishedAt, null);
  assert.equal(res.bodyText, null);
});

test("batch exposes the same article fields and isolates errors", async () => {
  const html = "<html><body><p>Example</p></body></html>";
  const { modelVersion, ...expected } = await extract(html);
  const batch = await extractMany([html, ""]);
  assert.equal(batch.modelVersion, modelVersion);
  assert.deepEqual(batch.results[0].result, expected);
  assert.equal(batch.results[1].status, "error");
});
