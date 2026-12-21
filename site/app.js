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
      <div class="meta"><time datetime="2026-11-18">November 18, 2026</time> · Press Release</div>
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

const BENCHMARKS = [
  { name: "webxtract (Tiny v8)", val: 51.8, featured: true },
  { name: "Tiny v7", val: 47.6 },
  { name: "V2 Large", val: 37.8 },
  { name: "Trafilatura", val: 29.2 },
  { name: "Mozilla Readability", val: 28.4 },
  { name: "Newspaper4k", val: 24.6 },
  { name: "Extractus", val: 13.8 },
];

let current = {
  label: SAMPLES[0].label,
  url: SAMPLES[0].url,
  html: SAMPLES[0].html,
  result: null,
  ms: 0,
};
let activeView = "highlighted";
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

function pct(v) {
  if (v == null || !Number.isFinite(v)) return "";
  return `${Math.round(v * 100)}%`;
}

function wordCount(s) {
  return (s || "").trim().split(/\s+/).filter(Boolean).length;
}

function renderBenchmarks() {
  const max = 60;
  $("bench-bars").innerHTML = BENCHMARKS.map(
    (b) => `
    <div class="bar-row ${b.featured ? "featured" : ""}">
      <span class="bar-label">${esc(b.name)}</span>
      <div class="bar-track"><div class="bar-fill" style="width:${(b.val / max) * 100}%"></div></div>
      <span class="bar-val">${b.val.toFixed(1)}%</span>
    </div>`,
  ).join("");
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
      empty: "No title found",
      conf: pct(r.titleConfidence),
      blocks: fb.title,
      sub: fb.title.length ? `block #${fb.title[0]} · click to scroll` : "from page metadata",
    },
    {
      key: "author",
      label: "authors",
      value: r.authors?.length ? r.authors.join(", ") : null,
      empty: "None (uncredited)",
      conf: pct(r.bylineConfidence),
      blocks: fb.author,
      sub: fb.author.length
        ? `${fb.author.length} match${fb.author.length > 1 ? "es" : ""} · click to scroll`
        : r.authors?.length
          ? "from structured metadata"
          : "0 hallucinated names",
    },
    {
      key: "date",
      label: "published",
      value: r.publishedAt,
      empty: "No date found",
      conf: pct(r.publishedAtConfidence),
      blocks: fb.date,
      sub: fb.date.length ? `block #${fb.date[0]} · click to scroll` : r.publishedAt ? "from metadata / URL" : "undated",
    },
    {
      key: "body",
      label: "body",
      value: r.bodyText ? `${wordCount(r.bodyText).toLocaleString()} words` : null,
      empty: "No body extracted",
      conf: pct(r.bodyConfidence),
      blocks: fb.body,
      sub: `${fb.body.length} of ${r.trace?.blocks?.length ?? 0} DOM blocks kept`,
    },
  ];

  const statusHtml = r.isArticle
    ? ""
    : `<div class="meta-card"><div class="meta-card-top"><span class="tag discarded">non-article</span><span class="muted tabular">${pct(r.isArticleConfidence)}</span></div><div class="meta-val empty">Classified as non-article page (homepage, index, or navigation).</div></div>`;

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
        <div class="meta-val ${c.value ? "" : "empty"}">${esc(c.value || c.empty)}</div>
        <div class="meta-sub">${esc(c.sub)}</div>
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

  const totalBlocks = r.trace?.blocks?.length ?? 0;
  const keptCount = (r.trace?.blocks || []).filter((b) => b.fields.length > 0).length;
  $("doc-stats").textContent = `${keptCount}/${totalBlocks} blocks kept`;

  if (activeView === "json") {
    const { trace: _, ...cleanJson } = r;
    canvas.innerHTML = `<pre class="raw-pre"></pre>`;
    canvas.firstChild.textContent = JSON.stringify(cleanJson, null, 2);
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
      r.authors?.length ? r.authors.join(", ") : "Uncredited",
      r.publishedAt || "Undated",
    ];
    const paras = (r.bodyText || "")
      .split(/\n{2,}/)
      .filter(Boolean)
      .map((p) => `<p>${esc(p)}</p>`)
      .join("");
    canvas.innerHTML = `
      <article class="clean-article">
        <h3>${esc(r.title || "Untitled")}</h3>
        <div class="clean-byline">${esc(metaBits.join(" · "))}</div>
        <div class="clean-body">${paras || '<p class="muted">No body text.</p>'}</div>
      </article>`;
    return;
  }

  // Default: Highlighted document boxes
  const blocks = r.trace?.blocks || [];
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
  $("paste-error").hidden = true;
  renderSamplePills(sampleId);
  try {
    const t0 = performance.now();
    const res = await extract(html, { url: url || null, trace: true });
    const ms = performance.now() - t0;
    current = { label, url: url || "", html, result: res, ms };
    activeField = null;
    fieldCursor = {};
    $("wb-status").textContent = "ready · tiny v8 (98.6 KB gz)";
    $("wb-source-url").textContent = url ? `${label} · ${url}` : label;
    $("wb-timing").textContent = `${ms.toFixed(2)} ms`;
    renderMetadata();
    renderCanvas();
  } catch (err) {
    $("paste-error").textContent = err.message || String(err);
    $("paste-error").hidden = false;
  }
}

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
    $("install-cmd").textContent = lang === "js" ? "npm install webxtract" : "pip install webxtract";
  });
});

$("copy-code").addEventListener("click", async () => {
  const isJs = !$("api-code-js").hidden;
  const txt = (isJs ? $("api-code-js") : $("api-code-py")).innerText;
  await navigator.clipboard.writeText(txt).catch(() => {});
  $("copy-code").textContent = "copied";
  setTimeout(() => ($("copy-code").textContent = "copy"), 1200);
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

// Copy output
$("copy-output").addEventListener("click", async () => {
  if (!current.result) return;
  const { trace: _, ...cleanJson } = current.result;
  const text =
    activeView === "html"
      ? current.html
      : activeView === "clean"
        ? [current.result.title, current.result.authors?.join(", "), current.result.publishedAt, current.result.bodyText].filter(Boolean).join("\n\n")
        : JSON.stringify(cleanJson, null, 2);
  await navigator.clipboard.writeText(text).catch(() => {});
  $("copy-output").textContent = "copied";
  setTimeout(() => ($("copy-output").textContent = "copy"), 1200);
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
    $("paste-error").textContent = "Paste an HTML document first.";
    $("paste-error").hidden = false;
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
    $("paste-drawer").hidden = false;
    $("paste-error").textContent = "File exceeds the 10 MB limit.";
    $("paste-error").hidden = false;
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

// Boot
renderBenchmarks();
init("./tiny.bin")
  .then(() => runExtraction(SAMPLES[0].html, SAMPLES[0].url, SAMPLES[0].label, SAMPLES[0].id))
  .catch((err) => {
    $("wb-status").textContent = "failed to load model: " + err.message;
  });
