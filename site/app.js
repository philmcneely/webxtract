import { extract, init } from "./webxtract.browser.mjs";

const $ = (id) => document.getElementById(id);

const SAMPLES = [
  {
    id: "deliveroo",
    label: "deliveroo.engineering",
    file: "./samples/deliveroo-eng.html",
    url: "https://deliveroo.engineering/2026/02/16/demystifying-ai-agents.html",
  },
  {
    id: "rand",
    label: "rand.org",
    file: "./samples/rand-policy.html",
    url: "https://www.rand.org/pubs/commentary/2026/12/regulation-tightened-and-gun-deaths-fell-now-rules.html",
  },
  {
    id: "robinsloan",
    label: "robinsloan.com",
    file: "./samples/robinsloan-essay.html",
    url: "https://www.robinsloan.com/lab/pretraining-filtering/",
  },
];

const sampleHtmlCache = new Map();

async function loadSampleHtml(sample) {
  if (sampleHtmlCache.has(sample.id)) return sampleHtmlCache.get(sample.id);
  const res = await fetch(sample.file);
  if (!res.ok) throw Error(`Failed to load sample ${sample.label}`);
  const html = await res.text();
  sampleHtmlCache.set(sample.id, html);
  return html;
}

const ENG_ROWS = [
  { name: "webxtract", featured: true, all4: 80.0, title: 97.3, author: 90.0, date: 96.0, body: 94.7 },
  { name: "JEV", all4: 74.7, title: 96.7, author: 87.3, date: 88.0, body: 98.0 },
  { name: "Readability", all4: 44.7, title: 80.7, author: 61.3, date: 59.3, body: 99.3 },
  { name: "Trafilatura", all4: 38.7, title: 74.7, author: 58.0, date: 92.0, body: 91.3 },
  { name: "Newspaper4k", all4: 38.7, title: 87.3, author: 51.3, date: 88.0, body: 87.3 },
  { name: "Extractus", all4: 30.7, title: 66.7, author: 42.0, date: 77.3, body: 98.0 },
];

const NON_ENG_ROWS = [
  { name: "webxtract", featured: true, all4: 77.4, title: 100.0, author: 83.9, date: 98.4, body: 90.3 },
  { name: "Readability", all4: 62.9, title: 96.8, author: 74.2, date: 85.5, body: 95.2 },
  { name: "Trafilatura", all4: 45.2, title: 96.8, author: 74.2, date: 77.4, body: 87.1 },
  { name: "Newspaper4k", all4: 41.9, title: 90.3, author: 59.7, date: 88.7, body: 79.0 },
  { name: "JEV", all4: 41.9, title: 91.9, author: 67.7, date: 67.7, body: 75.8 },
  { name: "Extractus", all4: 30.6, title: 79.0, author: 35.5, date: 80.6, body: 85.5 },
];

const ACCURACY_ROWS = [
  { name: "webxtract", featured: true, all4: 79.2, title: 98.1, author: 88.2, date: 96.7, body: 93.4 },
  { name: "JEV", all4: 65.1, title: 95.3, author: 81.6, date: 82.1, body: 91.5 },
  { name: "Readability", all4: 50.0, title: 85.4, author: 65.1, date: 67.0, body: 98.1 },
  { name: "Trafilatura", all4: 40.6, title: 81.1, author: 62.7, date: 87.7, body: 90.1 },
  { name: "Newspaper4k", all4: 39.6, title: 88.2, author: 53.8, date: 88.2, body: 84.9 },
  { name: "Extractus", all4: 30.7, title: 70.3, author: 40.1, date: 78.3, body: 94.3 },
];

const BREAKDOWN_GROUPS = [
  {
    title: "Engineering blogs",
    count: "150 pages",
    sub: "31 unseen publishers, incl. Meta, Canva & Databricks",
    rows: ENG_ROWS,
  },
  {
    title: "Non-engineering blogs",
    count: "62 pages",
    sub: "62 unseen websites across 13 topics",
    rows: NON_ENG_ROWS,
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
  { key: "med", label: "Median / page", max: 240, ticks: ["0ms", "60ms", "120ms", "180ms", "240ms"], fmt: (v) => `${v.toFixed(2)}ms` },
  { key: "total", label: "Total (62 pages)", max: 20000, ticks: ["0s", "5s", "10s", "15s", "20s"], fmt: (v) => (v >= 1000 ? `${(v / 1000).toFixed(2)}s` : `${v}ms`) },
];

const SPEED_ROWS = [
  { name: "webxtract", featured: true, med: 4.68, total: 355 },
  { name: "Trafilatura", med: 8.28, total: 1707 },
  { name: "Extractus", med: 15.41, total: 1408 },
  { name: "Readability", med: 20.51, total: 1620 },
  { name: "JEV", med: 197.3, total: 14362 },
  { name: "Newspaper4k", med: 221.53, total: 18581 },
];

const SIZE_METRICS = [
  { key: "kb", label: "Installed size", max: 44000, ticks: ["0MB", "11MB", "22MB", "33MB", "44MB"], fmt: (v) => (v >= 1024 ? `${(v / 1024).toFixed(2)}MB` : `${v}KB`) },
  { key: "pkgs", label: "Packages", max: 44, ticks: ["0", "11", "22", "33", "44"], fmt: (v) => `${v} ${v === 1 ? "pkg" : "pkgs"}` },
];

const SIZE_ROWS = [
  { name: "webxtract", featured: true, kb: 210, pkgs: 1 },
  { name: "Extractus", kb: 2865, pkgs: 16 },
  { name: "Readability", kb: 12874, pkgs: 40 },
  { name: "Trafilatura", kb: 27095, pkgs: 13 },
  { name: "Newspaper4k", kb: 42504, pkgs: 22 },
];

let accKey = "all4";
let showBreakdown = false;
let speedKey = "med";
let sizeKey = "kb";

let current = {
  label: SAMPLES[0].label,
  url: SAMPLES[0].url,
  html: "",
  result: null,
  ms: 0,
  jsRequired: null,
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

function highlightJsonValue(val, indent = "  ") {
  const raw = JSON.stringify(val, null, 2);
  const indented = raw
    .split("\n")
    .map((line, i) => (i === 0 ? line : indent + line))
    .join("\n");
  return esc(indented).replace(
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

const JSON_KEY_TO_FIELD = {
  title: "title",
  authors: "author",
  publishedAt: "date",
  bodyText: "body",
};

function renderHighlightedJson(obj) {
  const entries = Object.entries(obj);
  const lines = entries.map(([k, v], i) => {
    const comma = i < entries.length - 1 ? "," : "";
    const f = JSON_KEY_TO_FIELD[k];
    const lineHtml = `<span class="jk">&quot;${esc(k)}&quot;</span>: ${highlightJsonValue(v, "  ")}${comma}`;
    if (f) {
      const focused = activeField === f ? " focused-inline" : "";
      return `  <span class="json-field${focused}" id="json-field-${f}">${lineHtml}</span>`;
    }
    return `  ${lineHtml}`;
  });
  return `{\n${lines.join("\n")}\n}`;
}

function renderRawHtmlWithHighlight(html, fieldKey) {
  if (!fieldKey || !current.result) return esc(html);
  const r = current.result;
  let needle = null;
  if (fieldKey === "title") needle = r.title;
  else if (fieldKey === "author") needle = r.authors?.[0];
  else if (fieldKey === "date") needle = r.publishedAtRaw || r.publishedAt;
  else if (fieldKey === "body") needle = (r.bodyText || "").split(/\n+/)[0]?.slice(0, 60);

  if (!needle || needle.length < 3) return esc(html);
  const idx = html.toLowerCase().indexOf(needle.toLowerCase());
  if (idx < 0) return esc(html);
  return (
    esc(html.slice(0, idx)) +
    `<mark class="raw-hit" id="raw-hit">${esc(html.slice(idx, idx + needle.length))}</mark>` +
    esc(html.slice(idx + needle.length))
  );
}

function pct(v) {
  if (v == null || !Number.isFinite(v)) return "";
  return `${Math.round(v * 100)}%`;
}

function wordCount(s) {
  return (s || "").trim().split(/\s+/).filter(Boolean).length;
}

function detectJsRequired(html, res) {
  const blocks = res.trace?.blocks || [];
  const totalWords = blocks.reduce((n, b) => n + wordCount(b.text), 0);
  const hasScripts = /<script\b/i.test(html);
  const stripped = html.replace(/<script[\s\S]*?<\/script>/gi, "");
  const hasJsGateText =
    /(?:enable|turn on|requires?)\s+javascript|javascript\s+(?:is\s+required|must\s+be\s+enabled)|please\s+enable\s+cookies|checking\s+your\s+browser|just\s+a\s+moment/i.test(
      stripped,
    );
  const hasEmptySpaShell =
    hasScripts &&
    (blocks.length <= 2 || totalWords < 30) &&
    (/<div\s+id=["'][^"']+["'][^>]*>\s*<\/div>/i.test(html) ||
      /<noscript\b/i.test(html) ||
      /<script[^>]+type=["']module["']/i.test(html));

  if (!res.isArticle && (hasEmptySpaShell || (hasJsGateText && totalWords < 80))) {
    return {
      short: "This site requires JavaScript to render its content. webxtract parses raw HTML without running scripts.",
      detail: `Only ${blocks.length} visible text block${blocks.length === 1 ? "" : "s"} (${totalWords} words) were found in the raw HTML. Try a server-rendered URL, or paste rendered HTML from DevTools (Elements → Copy outerHTML).`,
    };
  }
  return null;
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

function renderBreakdown() {
  const el = $("acc-breakdown");
  const btn = $("toggle-breakdown");
  btn.setAttribute("aria-expanded", String(showBreakdown));
  btn.textContent = showBreakdown ? "hide breakdown" : "eng vs non-eng breakdown";
  el.hidden = !showBreakdown;
  if (!showBreakdown) return;

  const fields = ["title", "author", "date", "body"];
  el.innerHTML = BREAKDOWN_GROUPS.map((g) => {
    const best = {};
    for (const f of [...fields, "all4"]) {
      best[f] = Math.max(...g.rows.map((r) => r[f]));
    }
    const sorted = [...g.rows].sort((a, b) => b.all4 - a.all4);
    const bodyHtml = sorted
      .map(
        (r) => `
      <tr class="${r.featured ? "bd-featured" : ""}">
        <td>${esc(r.name)}</td>
        <td>
          <div class="bd-all4-cell">
            <div class="bd-mini-track"><div class="bd-mini-fill" style="width:${r.all4}%"></div></div>
            <span class="bd-all4-val">${r.all4.toFixed(1)}%</span>
          </div>
        </td>
        ${fields.map((f) => `<td class="${r[f] === best[f] ? "bd-best" : ""}">${r[f].toFixed(1)}%</td>`).join("")}
      </tr>`,
      )
      .join("");
    return `
      <div class="bd-card">
        <div class="bd-head">
          <h3>${esc(g.title)}</h3>
          <span class="bd-count">${esc(g.count)}</span>
        </div>
        <p class="bd-sub">${esc(g.sub)}</p>
        <table class="bd-table">
          <thead>
            <tr>
              <th>extractor</th>
              <th>all four</th>
              <th>title</th>
              <th>author</th>
              <th>date</th>
              <th>body</th>
            </tr>
          </thead>
          <tbody>${bodyHtml}</tbody>
        </table>
      </div>`;
  }).join("");
}

function renderBenchmarks() {
  renderBreakdown();
  renderGpuChart({
    gridId: "acc-grid",
    pillsId: "acc-pills",
    metrics: ACCURACY_METRICS,
    activeKey: accKey,
    onSelect: (k) => {
      accKey = k;
      renderBenchmarks();
    },
    rows: ACCURACY_ROWS,
    higherIsBetter: true,
    fmtVal: (v) => `${v.toFixed(1)}%`,
    fmtDelta: (r, v, base) => {
      if (r.featured) {
        const best = Math.max(...ACCURACY_ROWS.map((x) => x[accKey]));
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
    canvas.innerHTML = `<pre class="raw-pre">${renderHighlightedJson(cleanJson)}</pre>`;
    return;
  }

  if (activeView === "html") {
    canvas.innerHTML = `<pre class="raw-pre">${renderRawHtmlWithHighlight(current.html, activeField)}</pre>`;
    return;
  }

  if (activeView === "clean") {
    if (current.jsRequired) {
      canvas.innerHTML = `<div class="js-error-card"><div class="js-error-title">JavaScript required</div><p>${esc(current.jsRequired.short)}</p><p>${esc(current.jsRequired.detail)}</p></div>`;
      return;
    }
    if (!r.isArticle) {
      canvas.innerHTML = `<p class="muted">Non-article page — no article text extracted.</p>`;
      return;
    }
    const paras = (r.bodyText || "")
      .split(/\n{2,}/)
      .filter(Boolean)
      .map((p) => `<p>${esc(p)}</p>`)
      .join("");
    const auText = r.authors?.length ? r.authors.join(", ") : "None";
    const dtText = r.publishedAt || "None";
    canvas.innerHTML = `
      <article class="clean-article">
        <h3 id="clean-title" class="${activeField === "title" ? "focused-inline" : ""}">${esc(r.title || "None")}</h3>
        <div class="clean-byline">
          <span id="clean-author" class="${activeField === "author" ? "focused-inline" : ""}">${esc(auText)}</span>
          <span aria-hidden="true">·</span>
          <span id="clean-date" class="${activeField === "date" ? "focused-inline" : ""}">${esc(dtText)}</span>
        </div>
        <div id="clean-body" class="clean-body ${activeField === "body" ? "focused-inline" : ""}">${paras || '<p class="muted">None</p>'}</div>
      </article>`;
    return;
  }

  // Default: Highlighted document boxes (discarded hidden unless toggled on)
  if (current.jsRequired && !showDiscarded) {
    canvas.innerHTML = `<div class="js-error-card"><div class="js-error-title">JavaScript required</div><p>${esc(current.jsRequired.short)}</p><p>${esc(current.jsRequired.detail)}</p></div>`;
    return;
  }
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

  if (activeView === "highlighted") {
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
    return;
  }

  if (activeView === "json") {
    renderCanvas();
    const target = document.getElementById(`json-field-${fieldKey}`);
    if (target) target.scrollIntoView({ behavior: "smooth", block: "center" });
    return;
  }

  if (activeView === "clean") {
    renderCanvas();
    const target = document.getElementById(`clean-${fieldKey}`);
    if (target) target.scrollIntoView({ behavior: "smooth", block: "center" });
    return;
  }

  if (activeView === "html") {
    renderCanvas();
    const target = document.getElementById("raw-hit");
    if (target) target.scrollIntoView({ behavior: "smooth", block: "center" });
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
    const jsRequired = detectJsRequired(html, res);
    current = { label, url: url || "", html, result: res, ms, jsRequired };
    activeField = null;
    fieldCursor = {};
    $("wb-timing-top").textContent = `${ms.toFixed(2)} ms`;
    if (jsRequired) {
      setNotice(jsRequired.short, true);
    }
    renderMetadata();
    renderCanvas();
  } catch (err) {
    setNotice(err.message || String(err), true);
  }
}

async function selectSample(sample) {
  try {
    const html = await loadSampleHtml(sample);
    await runExtraction(html, sample.url, sample.label, sample.id);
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
  if (s) selectSample(s);
});

// Metadata click -> scroll & highlight inside whichever tab is active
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

// Breakdown toggle
$("toggle-breakdown").addEventListener("click", () => {
  showBreakdown = !showBreakdown;
  renderBreakdown();
});

// Boot (warm up JIT once so initial timing reflects steady-state extraction, excluding network)
renderBenchmarks();
Promise.all([init("./tiny.bin"), loadSampleHtml(SAMPLES[0])])
  .then(async ([, html]) => {
    await extract(html, { url: SAMPLES[0].url, trace: true });
    await runExtraction(html, SAMPLES[0].url, SAMPLES[0].label, SAMPLES[0].id);
  })
  .catch((err) => {
    setNotice("Failed to load model: " + err.message, true);
  });
