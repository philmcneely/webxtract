import { extract, init } from "./webxtract.browser.mjs";

const $ = (id) => document.getElementById(id);

const SAMPLES = [
  {
    id: "eng-blog",
    label: "eng-blog.html",
    url: "https://example.org/blog/batched-writes",
    html: `<!doctype html>
<html lang="en">
<head>
  <title>Why we batched our writes | Example Engineering</title>
  <meta property="og:type" content="article">
  <meta name="author" content="Tae Kim">
  <meta property="article:published_time" content="2026-05-04T10:00:00Z">
</head>
<body>
  <header>
    <nav><a href="/">Home</a> · <a href="/blog">Engineering</a> · <a href="/careers">Careers</a> · <a href="/login">Sign in</a></nav>
  </header>
  <main>
    <article>
      <h1>Why we batched our writes</h1>
      <p class="byline">By <a rel="author" href="/authors/tae">Tae Kim</a></p>
      <time datetime="2026-05-04">May 4, 2026</time>
      <p>Our crawler used to write one row per HTTP request. Even with connection pooling tuned, most of each worker's wall-clock time went into waiting for the database to acknowledge tiny single-row commits.</p>
      <p>We grouped incoming rows into fixed batches of 100 with a 250ms flush window. The same worker pool immediately jumped from 140 writes per second to over 4,800 writes per second with zero hardware changes.</p>
      <p>The trickiest failure mode wasn't throughput — it was partial retries. Whenever a single malformed URL failed a constraint check, the entire batch aborted. Splitting validation ahead of the buffer eliminated retry amplification completely.</p>
    </article>
    <aside class="newsletter">
      <p>Subscribe to our weekly engineering digest. Unsubscribe anytime.</p>
    </aside>
  </main>
  <footer>
    <a href="/share">Post on LinkedIn</a> · <a href="/privacy">Privacy Policy</a> · © 2026 Example Corp
  </footer>
</body>
</html>`,
  },
  {
    id: "uncredited",
    label: "uncredited-news.html",
    url: "https://civicpress.example/releases/2026/11/transit-battery-pilot",
    html: `<!doctype html>
<html lang="en">
<head>
  <title>City Transit Completes 12-Month Electric Bus Battery Trial — Civic Press</title>
  <meta property="og:type" content="article">
  <meta property="article:published_time" content="2026-11-18T14:30:00Z">
</head>
<body>
  <nav><a href="/">Newsroom</a> <a href="/press">Press Releases</a> <a href="/contact">Media Kit</a></nav>
  <div class="cookie-banner">We use cookies to improve site performance. Accept all.</div>
  <main>
    <article>
      <h1>City Transit Completes 12-Month Electric Bus Battery Trial</h1>
      <div class="meta"><time datetime="2026-11-18">November 18, 2026</time> · 3 min read</div>
      <p>METRO CENTER — After twelve months of cold-weather and summer peak operation across four arterial routes, the regional transit authority published final performance metrics from its 40-vehicle electric bus pilot.</p>
      <p>Fleet availability averaged 96.4 percent across 1.9 million revenue miles, outperforming diesel baselines on scheduled maintenance downtime while cutting depot energy costs by 31 percent.</p>
      <p>Overnight depot charging handled 92 percent of daily range requirements without mid-route swaps, though steep winter hills still required an extra 18 percent reserve margin on Route 14.</p>
    </article>
  </main>
  <footer>
    <p>Media inquiries: press@civicpress.example · Share on X · Print this page</p>
  </footer>
</body>
</html>`,
  },
  {
    id: "multi-author",
    label: "multi-author.html",
    url: "https://fieldnotes.example/2026/09/coastal-kelp-mapping",
    html: `<!doctype html>
<html lang="en">
<head>
  <title>Mapping Pacific Kelp Forests With Open Satellite Imagery</title>
  <meta property="og:type" content="article">
  <meta property="article:published_time" content="2026-09-12T08:00:00Z">
</head>
<body>
  <header><nav><a href="/">Field Notes</a> <a href="/issues">Archive</a> <a href="/about">About</a></nav></header>
  <article>
    <h1>Mapping Pacific Kelp Forests With Open Satellite Imagery</h1>
    <div class="byline">Written by <a rel="author" href="/team/maya">Maya Lin-Sato</a> and <a rel="author" href="/team/david">David Okafor</a></div>
    <time datetime="2026-09-12">September 12, 2026</time>
    <p>Giant kelp canopies can grow two feet in a single day and vanish just as quickly after a marine heatwave. Traditional dive surveys only cover a few kilometers of coastline per season.</p>
    <p>By combining 10-meter Sentinel-2 infrared bands with tidal height tables, our open pipeline reconstructs quarterly canopy density along 1,400 kilometers of coastline in under twenty minutes on a laptop.</p>
    <p>The biggest accuracy gain came from masking whitewater surf zones before classification — bright foam otherwise mimics the near-infrared reflectance of floating blades.</p>
  </article>
  <section class="related">
    <h3>Related stories</h3>
    <p>By Elena Torres — How estuary sensors survive winter storms</p>
  </section>
  <footer><p>Follow Field Notes · RSS Feed</p></footer>
</body>
</html>`,
  },
];

const ACCURACY_DATASETS = [
  {
    key: "blind62",
    label: "62 unseen sites (incl. JEV)",
    note: "Tested on 62 articles from websites the model has never seen during training (13 topics: news, finance, food, travel, essays, etc.). A page passes only if title and body match ≥90% of words, authors match exactly, and the publication date is exact.",
    rows: [
      { name: "webxtract", featured: true, all4: 77.4, title: 100.0, author: 83.9, date: 98.4, body: 90.3 },
      { name: "Mozilla Readability", all4: 62.9, title: 96.8, author: 74.2, date: 85.5, body: 95.2 },
      { name: "JEV (cloud API)", all4: 41.9, title: 91.9, author: 67.7, date: 67.7, body: 75.8 },
      { name: "Extractus", all4: 30.6, title: 79.0, author: 33.9, date: 80.6, body: 85.5 },
    ],
  },
  {
    key: "blind500",
    label: "500 unseen sites",
    note: "Tested on 500 articles from 500 websites the model has never seen during training (from the WCXB and AndyTheFactory public benchmarks). A page passes only if title and body match ≥90% of words, authors match exactly, and the publication date is exact.",
    rows: [
      { name: "webxtract", featured: true, all4: 51.8, title: 89.8, author: 76.2, date: 81.2, body: 88.6 },
      { name: "Trafilatura", all4: 29.2, title: 71.0, author: 64.2, date: 74.6, body: 84.4 },
      { name: "Mozilla Readability", all4: 28.4, title: 71.2, author: 62.0, date: 63.4, body: 83.8 },
      { name: "Newspaper4k", all4: 24.6, title: 78.2, author: 52.4, date: 70.2, body: 79.8 },
      { name: "Extractus", all4: 13.8, title: 64.8, author: 39.0, date: 61.4, body: 80.0 },
    ],
  },
];

const ACCURACY_METRICS = [
  { key: "all4", label: "All four", max: 100, ticks: ["0%", "25%", "50%", "75%", "100%"] },
  { key: "title", label: "Title", max: 100, ticks: ["0%", "25%", "50%", "75%", "100%"] },
  { key: "author", label: "Author", max: 100, ticks: ["0%", "25%", "50%", "75%", "100%"] },
  { key: "date", label: "Date", max: 100, ticks: ["0%", "25%", "50%", "75%", "100%"] },
  { key: "body", label: "Body", max: 100, ticks: ["0%", "25%", "50%", "75%", "100%"] },
];

const SPEED_METRICS = [
  { key: "med", label: "Median / page", max: 210, ticks: ["0ms", "52ms", "105ms", "158ms", "210ms"], fmt: (v) => `${v.toFixed(2)}ms` },
  { key: "total", label: "Total (62 pages)", max: 15000, ticks: ["0s", "3.8s", "7.5s", "11.3s", "15.0s"], fmt: (v) => (v >= 1000 ? `${(v / 1000).toFixed(2)}s` : `${v}ms`) },
];

const SPEED_ROWS = [
  { name: "webxtract", featured: true, med: 4.68, total: 355 },
  { name: "Readability + linkedom", med: 5.75, total: 400 },
  { name: "Extractus", med: 15.41, total: 1408 },
  { name: "Readability + jsdom", med: 20.51, total: 1620 },
  { name: "JEV (cloud API)", med: 197.3, total: 14362 },
];

const SIZE_METRICS = [
  { key: "kb", label: "Installed size", max: 13500, ticks: ["0KB", "3.4MB", "6.8MB", "10.1MB", "13.5MB"], fmt: (v) => (v >= 1024 ? `${(v / 1024).toFixed(2)}MB` : `${v}KB`) },
  { key: "pkgs", label: "Packages", max: 44, ticks: ["0", "11", "22", "33", "44"], fmt: (v) => `${v} ${v === 1 ? "pkg" : "pkgs"}` },
];

const SIZE_ROWS = [
  { name: "webxtract", featured: true, kb: 210, pkgs: 1 },
  { name: "Readability + linkedom", kb: 2698, pkgs: 15 },
  { name: "Extractus", kb: 2865, pkgs: 16 },
  { name: "Readability + jsdom", kb: 12874, pkgs: 40 },
];

let accDatasetKey = "blind62";
let accKey = "all4";
let speedKey = "med";
let sizeKey = "kb";

let current = {
  label: SAMPLES[0].label,
  url: SAMPLES[0].url,
  html: SAMPLES[0].html,
  result: null,
  ms: 0,
};
let activeView = "highlighted";
let showDiscarded = false;
let activeField = null;
let fieldCursor = {};

function esc(s) {
  return String(s ?? "").replace(/[&<>"']/g, (c) => ({
    "&": "&amp;",
    "<": "&lt;",
    ">": "&gt;",
    '"': "&quot;",
    "'": "&#39;",
  }[c]));
}

function highlightJson(obj) {
  const raw = JSON.stringify(obj, null, 2);
  return esc(raw).replace(
    /(&quot;(?:\\.|[^&]|&(?!quot;))*?&quot;)(\s*:)?|\b(true|false|null)\b|-?\d+(?:\.\d+)?(?:[eE][+-]?\d+)?/g,
    (match, str, colon, boolNull) => {
      if (str) {
        return colon
          ? `<span class="jk">${str}</span>${colon}`
          : `<span class="js">${str}</span>`;
      }
      if (boolNull) return `<span class="jb">${boolNull}</span>`;
      return `<span class="jn">${match}</span>`;
    },
  );
}

function pct(v) {
  if (v == null || !Number.isFinite(v)) return "";
  return `${Math.round(v * 100)}%`;
}

function wordCount(s) {
  return (s || "").trim().split(/\s+/).filter(Boolean).length;
}

function setNotice(msg, isError = false) {
  const el = $("wb-notice");
  if (!msg) {
    el.hidden = true;
    el.textContent = "";
    el.classList.remove("error");
    return;
  }
  el.textContent = msg;
  el.classList.toggle("error", isError);
  el.hidden = false;
}

function renderGpuChart({ gridId, pillsId, metrics, activeKey, onSelect, rows, higherIsBetter, fmtVal, fmtDelta }) {
  const m = metrics.find((x) => x.key === activeKey) || metrics[0];
  $(pillsId).innerHTML = metrics
    .map(
      (x) =>
        `<button class="chart-pill ${x.key === activeKey ? "active" : ""}" data-chart-key="${x.key}" role="tab" aria-selected="${x.key === activeKey}">${esc(x.label)}</button>`,
    )
    .join("");

  const featured = rows.find((r) => r.featured);
  const base = featured[activeKey];
  const sorted = [...rows].sort((a, b) =>
    higherIsBetter ? b[activeKey] - a[activeKey] : a[activeKey] - b[activeKey],
  );

  const axisHtml = `
    <div class="chart-axis">
      <span></span>
      <div class="axis-ticks">${m.ticks.map((t) => `<span>${esc(t)}</span>`).join("")}</div>
      <span></span>
    </div>`;

  const rowsHtml = sorted
    .map((r) => {
      const val = r[activeKey];
      const pctW = Math.min(100, Math.max(0.6, (val / m.max) * 100));
      const delta = fmtDelta(r, val, base);
      const showInside = pctW > 76;
      return `
        <div class="bar-row ${r.featured ? "featured" : ""}">
          <span class="bar-label" title="${esc(r.name)}">${esc(r.name)}</span>
          <div class="bar-track">
            <div class="bar-fill ${r.featured ? "featured-fill" : ""}" style="width:${pctW.toFixed(2)}%"></div>
            ${delta ? `<span class="bar-delta" style="left:${showInside ? "8px" : pctW.toFixed(2) + "%"};${showInside ? "color:#fff;padding-left:0;" : ""}">${esc(delta)}</span>` : ""}
          </div>
          <span class="bar-val">${esc(fmtVal(val, m))}</span>
        </div>`;
    })
    .join("");

  $(gridId).innerHTML = axisHtml + rowsHtml;
  $(pillsId).onclick = (e) => {
    const btn = e.target.closest("[data-chart-key]");
    if (!btn) return;
    onSelect(btn.dataset.chartKey);
  };
}

function renderBenchmarks() {
  const ds = ACCURACY_DATASETS.find((d) => d.key === accDatasetKey) || ACCURACY_DATASETS[0];
  $("acc-dataset-pills").innerHTML = ACCURACY_DATASETS.map(
    (d) =>
      `<button class="chart-pill ${d.key === accDatasetKey ? "active" : ""}" data-ds-key="${d.key}" role="tab" aria-selected="${d.key === accDatasetKey}">${esc(d.label)}</button>`,
  ).join("");
  $("acc-dataset-pills").onclick = (e) => {
    const btn = e.target.closest("[data-ds-key]");
    if (!btn) return;
    accDatasetKey = btn.dataset.dsKey;
    renderBenchmarks();
  };
  $("acc-note").textContent = ds.note;

  renderGpuChart({
    gridId: "acc-grid",
    pillsId: "acc-pills",
    metrics: ACCURACY_METRICS,
    activeKey: accKey,
    onSelect: (k) => {
      accKey = k;
      renderBenchmarks();
    },
    rows: ds.rows,
    higherIsBetter: true,
    fmtVal: (v) => `${v.toFixed(1)}%`,
    fmtDelta: (r, v, base) => {
      if (r.featured) {
        const best = Math.max(...ds.rows.map((x) => x[accKey]));
        return v >= best ? "best" : `${(v - best).toFixed(1)} pts`;
      }
      const diff = base - v;
      return diff > 0 ? `−${diff.toFixed(1)} pts` : diff === 0 ? "tied" : `+${(-diff).toFixed(1)} pts`;
    },
  });

  renderGpuChart({
    gridId: "speed-grid",
    pillsId: "speed-pills",
    metrics: SPEED_METRICS,
    activeKey: speedKey,
    onSelect: (k) => {
      speedKey = k;
      renderBenchmarks();
    },
    rows: SPEED_ROWS,
    higherIsBetter: false,
    fmtVal: (v, m) => m.fmt(v),
    fmtDelta: (r, v, base) => {
      if (r.featured) return "fastest";
      const ratio = v / base;
      return `${ratio.toFixed(1)}× slower`;
    },
  });

  renderGpuChart({
    gridId: "size-grid",
    pillsId: "size-pills",
    metrics: SIZE_METRICS,
    activeKey: sizeKey,
    onSelect: (k) => {
      sizeKey = k;
      renderBenchmarks();
    },
    rows: SIZE_ROWS,
    higherIsBetter: false,
    fmtVal: (v, m) => m.fmt(v),
    fmtDelta: (r, v, base) => {
      if (r.featured) return "zero deps";
      const ratio = v / base;
      return sizeKey === "kb" ? `${ratio.toFixed(1)}× larger` : `${v}× packages`;
    },
  });
}

function renderSamplePills(selectedId) {
  $("sample-pills").innerHTML = SAMPLES.map(
    (s) => `
    <button class="sample-pill ${s.id === selectedId ? "active" : ""}" data-sample="${s.id}">
      ${esc(s.label)}
    </button>`,
  ).join("");
}

function renderMetadata() {
  const r = current.result;
  if (!r) return;
  const fb = r.trace?.fieldBlocks || { title: [], author: [], date: [], body: [] };
  const cards = [
    {
      key: "title",
      label: "title",
      value: r.title,
      conf: pct(r.titleConfidence),
      sub: fb.title.length ? `block #${fb.title[0]}` : r.title ? "from page metadata" : "",
    },
    {
      key: "author",
      label: "authors",
      value: r.authors?.length ? r.authors.join(", ") : null,
      conf: pct(r.bylineConfidence),
      sub: fb.author.length
        ? `${fb.author.length} match${fb.author.length > 1 ? "es" : ""}`
        : r.authors?.length
          ? "from metadata"
          : "",
    },
    {
      key: "date",
      label: "published",
      value: r.publishedAt,
      conf: pct(r.publishedAtConfidence),
      sub: fb.date.length ? `block #${fb.date[0]}` : r.publishedAt ? "from metadata" : "",
    },
    {
      key: "body",
      label: "body",
      value: r.bodyText ? `${wordCount(r.bodyText).toLocaleString()} words` : null,
      conf: pct(r.bodyConfidence),
      sub: fb.body.length ? `${fb.body.length} blocks` : "",
    },
  ];

  const statusHtml = r.isArticle
    ? ""
    : `<div class="meta-card"><div class="meta-card-top"><span class="tag discarded">non-article</span><span class="muted tabular">${pct(r.isArticleConfidence)}</span></div><div class="meta-val empty">Non-article page</div></div>`;

  $("meta-list").innerHTML =
    statusHtml +
    cards
      .map(
        (c) => `
      <button class="meta-card ${activeField === c.key ? "active" : ""}" data-meta-field="${c.key}">
        <div class="meta-card-top">
          <span class="tag ${c.key}">${c.label}</span>
          <span class="muted tabular">${c.conf}</span>
        </div>
        <div class="meta-val ${c.value ? "" : "empty"}">${esc(c.value || "None")}</div>
        ${c.sub ? `<div class="meta-sub">${esc(c.sub)}</div>` : ""}
      </button>`,
      )
      .join("");
}

function renderCanvas() {
  const r = current.result;
  const canvas = $("doc-canvas");
  if (!r) return;

  for (const btn of $("view-tabs").children) {
    const on = btn.dataset.view === activeView;
    btn.classList.toggle("active", on);
    btn.setAttribute("aria-selected", String(on));
  }

  const toggleBtn = $("toggle-discarded");
  toggleBtn.hidden = activeView !== "highlighted";
  toggleBtn.textContent = showDiscarded ? "hide discarded" : "show discarded";
  toggleBtn.setAttribute("aria-pressed", String(showDiscarded));

  if (activeView === "json") {
    const { trace: _, ...cleanJson } = r;
    canvas.innerHTML = `<pre class="raw-pre">${highlightJson(cleanJson)}</pre>`;
    return;
  }

  if (activeView === "html") {
    canvas.innerHTML = `<pre class="raw-pre"></pre>`;
    canvas.firstChild.textContent = current.html;
    return;
  }

  if (activeView === "clean") {
    if (!r.isArticle) {
      canvas.innerHTML = `<p class="muted">Non-article page — no article text extracted.</p>`;
      return;
    }
    const metaBits = [
      r.authors?.length ? r.authors.join(", ") : null,
      r.publishedAt || null,
    ].filter(Boolean);
    const paras = (r.bodyText || "")
      .split(/\n{2,}/)
      .filter(Boolean)
      .map((p) => `<p>${esc(p)}</p>`)
      .join("");
    canvas.innerHTML = `
      <article class="clean-article">
        <h3>${esc(r.title || "Untitled")}</h3>
        ${metaBits.length ? `<div class="clean-byline">${esc(metaBits.join(" · "))}</div>` : ""}
        <div class="clean-body">${paras || '<p class="muted">None</p>'}</div>
      </article>`;
    return;
  }

  // Default: Highlighted document boxes (discarded hidden unless toggled on)
  const allBlocks = r.trace?.blocks || [];
  const blocks = showDiscarded ? allBlocks : allBlocks.filter((b) => b.fields.length > 0);
  canvas.innerHTML = `<div class="doc-blocks">${blocks
    .map((b) => {
      const kept = b.fields.length > 0;
      const primary = b.fields[0] || "discarded";
      const fieldClasses = b.fields.map((f) => `f-${f}`).join(" ");
      const tags = kept
        ? b.fields.map((f) => `<span class="tag ${f}">${f}</span>`).join("")
        : `<span class="tag discarded">discarded</span>`;
      return `
        <div class="doc-block ${kept ? "kept " + fieldClasses : "discarded"}" id="block-${b.id}" data-block-fields="${b.fields.join(",")}" data-primary-field="${primary}">
          <div class="block-meta">
            ${tags}
            <span>&lt;${esc(b.tag)}&gt; #${b.id}</span>
            ${kept && b.fields.includes("body") ? `<span class="tabular">p=${b.bodyScore.toFixed(2)}</span>` : ""}
          </div>
          <p class="block-text">${esc(b.text)}</p>
        </div>`;
    })
    .join("")}</div>`;
}

function jumpToField(fieldKey) {
  activeField = fieldKey;
  renderMetadata();
  if (activeView !== "highlighted") {
    activeView = "highlighted";
    renderCanvas();
  }
  const ids = current.result?.trace?.fieldBlocks?.[fieldKey] || [];
  const canvas = $("doc-canvas");
  canvas.querySelectorAll(".doc-block.focused").forEach((el) => el.classList.remove("focused"));
  if (!ids.length) return;

  const idx = (fieldCursor[fieldKey] || 0) % ids.length;
  fieldCursor[fieldKey] = idx + 1;
  const target = document.getElementById(`block-${ids[idx]}`);
  if (target) {
    target.classList.add("focused");
    target.scrollIntoView({ behavior: "smooth", block: "center" });
  }
}

async function runExtraction(html, url, label, sampleId = null) {
  setNotice("");
  renderSamplePills(sampleId);
  try {
    await init("./tiny.bin");
    const t0 = performance.now();
    const res = await extract(html, { url: url || null, trace: true });
    const ms = performance.now() - t0;
    current = { label, url: url || "", html, result: res, ms };
    activeField = null;
    fieldCursor = {};
    $("wb-timing-top").textContent = `${ms.toFixed(2)} ms`;
    renderMetadata();
    renderCanvas();
  } catch (err) {
    setNotice(err.message || String(err), true);
  }
}

async function fetchAndExtractUrl(rawUrl) {
  const trimmed = (rawUrl || "").trim();
  if (!/^https?:\/\/\S+/i.test(trimmed)) {
    setNotice("Enter a valid http(s) article URL.", true);
    return;
  }
  $("fetch-url-btn").disabled = true;
  setNotice(`Fetching ${trimmed}…`);
  try {
    const res = await fetch(`/api/fetch?url=${encodeURIComponent(trimmed)}`);
    const data = await res.json().catch(() => ({}));
    if (!res.ok || !data.html) {
      throw Error(data.error || `Could not fetch URL (HTTP ${res.status}). Paste or upload HTML instead.`);
    }
    const host = new URL(data.url || trimmed).hostname.replace(/^www\./, "");
    await runExtraction(data.html, data.url || trimmed, host, null);
  } catch (err) {
    setNotice(err.message || "Could not fetch URL. Try Paste HTML or Upload .html.", true);
  } finally {
    $("fetch-url-btn").disabled = false;
  }
}

// Install copy
$("copy-install").addEventListener("click", async () => {
  await navigator.clipboard.writeText("npm install webxtract").catch(() => {});
  $("copy-install").textContent = "copied";
  setTimeout(() => ($("copy-install").textContent = "copy"), 1200);
});

// Language snippet switcher
document.querySelectorAll(".lang-tab").forEach((btn) => {
  btn.addEventListener("click", () => {
    const lang = btn.dataset.lang;
    document.querySelectorAll(".lang-tab").forEach((b) => {
      const on = b.dataset.lang === lang;
      b.classList.toggle("active", on);
      b.setAttribute("aria-selected", String(on));
    });
    $("api-code-js").hidden = lang !== "js";
    $("api-code-py").hidden = lang !== "py";
  });
});

$("copy-code").addEventListener("click", async () => {
  const isJs = !$("api-code-js").hidden;
  const txt = (isJs ? $("api-code-js") : $("api-code-py")).innerText;
  await navigator.clipboard.writeText(txt).catch(() => {});
  $("copy-code").textContent = "copied";
  setTimeout(() => ($("copy-code").textContent = "copy"), 1200);
});

// URL auto-fetch on paste, Enter, or click
$("fetch-url-input").addEventListener("paste", (e) => {
  const pasted = (e.clipboardData?.getData("text") || "").trim();
  if (/^https?:\/\/\S+/i.test(pasted)) {
    setTimeout(() => fetchAndExtractUrl(pasted), 0);
  }
});

$("fetch-url-input").addEventListener("keydown", (e) => {
  if (e.key === "Enter") {
    e.preventDefault();
    fetchAndExtractUrl($("fetch-url-input").value);
  }
});

$("fetch-url-btn").addEventListener("click", () => {
  fetchAndExtractUrl($("fetch-url-input").value);
});

// Sample clicks
$("sample-pills").addEventListener("click", (e) => {
  const btn = e.target.closest("[data-sample]");
  if (!btn) return;
  const s = SAMPLES.find((x) => x.id === btn.dataset.sample);
  if (s) runExtraction(s.html, s.url, s.label, s.id);
});

// Metadata click -> scroll to highlighted box
$("meta-list").addEventListener("click", (e) => {
  const card = e.target.closest("[data-meta-field]");
  if (!card) return;
  jumpToField(card.dataset.metaField);
});

// Document box click -> highlight metadata card
$("doc-canvas").addEventListener("click", (e) => {
  const block = e.target.closest(".doc-block.kept");
  if (!block) return;
  const primary = block.dataset.primaryField;
  if (!primary || primary === "discarded") return;
  activeField = primary;
  renderMetadata();
  $("doc-canvas").querySelectorAll(".doc-block.focused").forEach((el) => el.classList.remove("focused"));
  block.classList.add("focused");
});

// View tabs
$("view-tabs").addEventListener("click", (e) => {
  const btn = e.target.closest("[data-view]");
  if (!btn) return;
  activeView = btn.dataset.view;
  renderCanvas();
});

// Toggle discarded blocks in highlighted view
$("toggle-discarded").addEventListener("click", () => {
  showDiscarded = !showDiscarded;
  renderCanvas();
});

// Paste drawer
$("toggle-paste").addEventListener("click", () => {
  const open = $("paste-drawer").hidden;
  $("paste-drawer").hidden = !open;
  $("toggle-paste").setAttribute("aria-expanded", String(open));
  if (open) $("html-input").focus();
});

$("close-paste").addEventListener("click", () => {
  $("paste-drawer").hidden = true;
  $("toggle-paste").setAttribute("aria-expanded", "false");
});

$("run-paste").addEventListener("click", () => {
  const html = $("html-input").value;
  const url = $("url-input").value.trim();
  if (!html.trim()) {
    setNotice("Paste an HTML document first.", true);
    return;
  }
  $("paste-drawer").hidden = true;
  $("toggle-paste").setAttribute("aria-expanded", "false");
  runExtraction(html, url, "pasted.html", null);
});

// File upload
async function handleFile(file) {
  if (!file) return;
  if (file.size > 10 * 1024 * 1024) {
    setNotice("File exceeds the 10 MB limit.", true);
    return;
  }
  const html = await file.text();
  $("html-input").value = html;
  $("paste-drawer").hidden = true;
  runExtraction(html, $("url-input").value.trim(), file.name, null);
}

$("file-input").addEventListener("change", (e) => {
  handleFile(e.target.files?.[0]);
  e.target.value = "";
});

// Drag and drop .html onto workbench
const wb = $("workbench");
wb.addEventListener("dragover", (e) => {
  e.preventDefault();
  wb.classList.add("dragover");
});
wb.addEventListener("dragleave", () => wb.classList.remove("dragover"));
wb.addEventListener("drop", (e) => {
  e.preventDefault();
  wb.classList.remove("dragover");
  handleFile(e.dataTransfer?.files?.[0]);
});

// Boot (warm up JIT once so initial timing reflects steady-state extraction, excluding network)
renderBenchmarks();
init("./tiny.bin")
  .then(async () => {
    await extract(SAMPLES[0].html, { url: SAMPLES[0].url, trace: true });
    await runExtraction(SAMPLES[0].html, SAMPLES[0].url, SAMPLES[0].label, SAMPLES[0].id);
  })
  .catch((err) => {
    setNotice("Failed to load model: " + err.message, true);
  });
