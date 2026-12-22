import { extract, init } from "./webxtract.browser.mjs";
import sampleHtml from "./samples/articles.mjs";

const $ = (id) => document.getElementById(id);

const ENG_ROWS = [
  { name: "webxtract", featured: true, all4: 80.0, title: 97.3, author: 90.0, date: 96.0, body: 94.7 },
  { name: "JEV", all4: 74.7, title: 96.7, author: 87.3, date: 88.0, body: 98.0 },
  { name: "Readability", all4: 44.7, title: 80.7, author: 61.3, date: 59.3, body: 99.3 },
  { name: "Trafilatura", all4: 38.7, title: 74.7, author: 58.0, date: 92.0, body: 91.3 },
  { name: "Newspaper4k", all4: 38.7, title: 87.3, author: 51.3, date: 88.0, body: 87.3 },
  { name: "Extractus", all4: 30.7, title: 66.7, author: 42.0, date: 77.3, body: 98.0 },
];

const NON_ENG_ROWS = [
  { name: "webxtract", featured: true, meta3: 87.1, all4: 82.3, title: 100.0, author: 87.1, date: 98.4, body: 91.9 },
  { name: "Readability", meta3: 67.7, all4: 62.9, title: 96.8, author: 74.2, date: 85.5, body: 95.2 },
  { name: "Clairic-Flash (9B)", noBody: true, meta3: 66.1, all4: 0.0, title: 91.9, author: 87.1, date: 80.6, body: 0.0 },
  { name: "Clairic (27B)", noBody: true, meta3: 62.9, all4: 0.0, title: 96.8, author: 79.0, date: 77.4, body: 0.0 },
  { name: "Trafilatura", meta3: 51.6, all4: 45.2, title: 96.8, author: 74.2, date: 77.4, body: 87.1 },
  { name: "Newspaper4k", meta3: 51.6, all4: 41.9, title: 90.3, author: 59.7, date: 88.7, body: 79.0 },
  { name: "JEV", meta3: 48.4, all4: 41.9, title: 88.7, author: 64.5, date: 64.5, body: 75.8 },
  { name: "Extractus", meta3: 30.6, all4: 30.6, title: 79.0, author: 33.9, date: 80.6, body: 85.5 },
];

const ACCURACY_ROWS = NON_ENG_ROWS;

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
    sub: "62 unseen websites across 13 topics (incl. Clairic 9B & 27B)",
    rows: NON_ENG_ROWS,
  },
];

const ACCURACY_METRICS = [
  {
    key: "meta3",
    label: "3 Fields",
    tip: "Excludes Body — Clairic models cap text outputs at 256 tokens",
    max: 100,
    ticks: ["0%", "25%", "50%", "75%", "100%"],
  },
  { key: "all4", label: "4 Fields", max: 100, ticks: ["0%", "25%", "50%", "75%", "100%"] },
  { key: "title", label: "Title", max: 100, ticks: ["0%", "25%", "50%", "75%", "100%"] },
  { key: "author", label: "Author", max: 100, ticks: ["0%", "25%", "50%", "75%", "100%"] },
  { key: "date", label: "Date", max: 100, ticks: ["0%", "25%", "50%", "75%", "100%"] },
  { key: "body", label: "Body", max: 100, ticks: ["0%", "25%", "50%", "75%", "100%"] },
];

const SPEED_METRICS = [
  {
    key: "med",
    label: "Median / page",
    log: true,
    logMin: 1,
    logMax: 30000,
    ticks: ["1ms", "10ms", "100ms", "1s", "10s", "30s"],
    fmt: (v) => (v >= 1000 ? `${(v / 1000).toFixed(1)}s` : `${v.toFixed(v < 10 ? 2 : 1)}ms`),
  },
  {
    key: "total",
    label: "Total (62 pages)",
    log: true,
    logMin: 100,
    logMax: 2000000,
    ticks: ["0.1s", "1s", "10s", "100s", "2000s"],
    fmt: (v) => (v >= 60000 ? `${(v / 60000).toFixed(1)}m` : v >= 1000 ? `${(v / 1000).toFixed(2)}s` : `${Math.round(v)}ms`),
  },
];

const SPEED_ROWS = [
  { name: "webxtract", featured: true, med: 4.37, total: 328 },
  { name: "Trafilatura", med: 8.28, total: 1707 },
  { name: "Extractus", med: 15.41, total: 1408 },
  { name: "Readability", med: 20.51, total: 1620 },
  { name: "JEV", med: 197.3, total: 14362 },
  { name: "Newspaper4k", med: 221.53, total: 18581 },
  { name: "Clairic-Flash (9B)", med: 16129.4, total: 992700 },
  { name: "Clairic (27B)", med: 21193.0, total: 1306600 },
];

const SIZE_METRICS = [
  { key: "kb", label: "Installed size", max: 44000, ticks: ["0MB", "11MB", "22MB", "33MB", "44MB"], fmt: (v) => (v >= 1024 ? `${(v / 1024).toFixed(2)}MB` : `${v}KB`) },
  { key: "pkgs", label: "Packages", max: 44, ticks: ["0", "11", "22", "33", "44"], fmt: (v) => `${v} ${v === 1 ? "pkg" : "pkgs"}` },
];

const SIZE_ROWS = [
  { name: "webxtract", featured: true, kb: 209, pkgs: 1 },
  { name: "Extractus", kb: 2865, pkgs: 16 },
  { name: "Readability", kb: 12874, pkgs: 40 },
  { name: "Trafilatura", kb: 27095, pkgs: 13 },
  { name: "Newspaper4k", kb: 42504, pkgs: 22 },
];

let accKey = "meta3";
let showBreakdown = false;
let speedKey = "med";
let sizeKey = "kb";

function esc(s) {
  return String(s ?? "").replace(/[&<>"']/g, (c) => ({
    "&": "&amp;",
    "<": "&lt;",
    ">": "&gt;",
    '"': "&quot;",
    "'": "&#39;",
  }[c]));
}

function renderGpuChart({ gridId, pillsId, metrics, activeKey, onSelect, rows, higherIsBetter, fmtVal, fmtDelta, isNaRow, rowTip }) {
  const m = metrics.find((x) => x.key === activeKey) || metrics[0];
  $(pillsId).innerHTML = metrics
    .map(
      (x) =>
        `<button class="chart-pill ${x.key === activeKey ? "active" : ""}" data-chart-key="${x.key}" role="tab" aria-selected="${x.key === activeKey}"${x.tip ? ` data-tip="${esc(x.tip)}"` : ""}>${esc(x.label)}</button>`,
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
      const na = Boolean(isNaRow?.(r, activeKey));
      const val = r[activeKey];
      let pctW;
      if (na) {
        pctW = 0;
      } else if (m.log) {
        const lo = Math.log10(m.logMin);
        const hi = Math.log10(m.logMax);
        pctW = Math.min(100, Math.max(2, ((Math.log10(Math.max(m.logMin, val)) - lo) / (hi - lo)) * 100));
      } else {
        pctW = val <= 0 ? 0 : Math.min(100, Math.max(0.6, (val / m.max) * 100));
      }
      const delta = fmtDelta(r, val, base);
      const tip = rowTip?.(r, activeKey);
      const showInside = !na && pctW > 76;
      return `
        <div class="bar-row ${r.featured ? "featured" : ""} ${na ? "is-na" : ""}">
          <span class="bar-label" title="${esc(r.name)}">${esc(r.name)}</span>
          <div class="bar-track">
            <div class="bar-fill ${r.featured ? "featured-fill" : ""}" style="width:${pctW.toFixed(2)}%"></div>
            ${delta ? `<span class="bar-delta" style="left:${showInside ? "8px" : pctW.toFixed(2) + "%"};${showInside ? "color:#fff;padding-left:0;" : ""}"${tip ? ` data-tip="${esc(tip)}"` : ""}>${esc(delta)}</span>` : ""}
          </div>
          <span class="bar-val">${esc(fmtVal(val, m, r))}</span>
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
      best[f] = Math.max(...g.rows.map((r) => (r.noBody && (f === "body" || f === "all4") ? -1 : r[f])));
    }
    const sorted = [...g.rows].sort((a, b) => (b.all4 - a.all4) || ((b.meta3 || 0) - (a.meta3 || 0)));
    const bodyHtml = sorted
      .map(
        (r) => `
      <tr class="${r.featured ? "bd-featured" : ""}">
        <td>${esc(r.name)}</td>
        <td>
          <div class="bd-all4-cell">
            <div class="bd-mini-track"><div class="bd-mini-fill" style="width:${r.noBody ? 0 : r.all4}%"></div></div>
            <span class="bd-all4-val">${r.noBody ? "—" : `${r.all4.toFixed(1)}%`}</span>
          </div>
        </td>
        ${fields
          .map((f) => {
            if (r.noBody && f === "body") return `<td class="muted">—</td>`;
            return `<td class="${r[f] === best[f] ? "bd-best" : ""}">${r[f].toFixed(1)}%</td>`;
          })
          .join("")}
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
              <th></th>
              <th>4 fields</th>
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
    isNaRow: (r, k) => Boolean(r.noBody && (k === "all4" || k === "body")),
    rowTip: (r, k) =>
      r.noBody && (k === "all4" || k === "body")
        ? "Clairic models cap out at 256 output tokens, so full article bodies couldn't be measured"
        : null,
    fmtVal: (v, m, r) => (r?.noBody && (accKey === "all4" || accKey === "body") ? "N/A" : `${v.toFixed(1)}%`),
    fmtDelta: (r, v, base) => {
      if (r.noBody && (accKey === "all4" || accKey === "body")) return "N/A — token limit exceeded";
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
      return ratio >= 100 ? `${Math.round(ratio).toLocaleString()}× slower` : `${ratio.toFixed(1)}× slower`;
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

// Breakdown toggle
$("toggle-breakdown").addEventListener("click", () => {
  showBreakdown = !showBreakdown;
  renderBreakdown();
});

renderBenchmarks();

// Live demo
const demo = $("demo");
const input = $("fetch-url-input");
const clear = demo.querySelector(".wx-clear");
const link = demo.querySelector(".wx-link");
const original = demo.querySelector(".wx-original");
const examples = [...demo.querySelectorAll("[data-url]")];
const notice = demo.querySelector(".wx-alert");
const statusText = demo.querySelector(".wx-time");
const check = demo.querySelector(".wx-status svg");
const toggle = demo.querySelector(".wx-toggle");
const result = demo.querySelector(".wx-result");
const json = $("demo-json");
let pending;

function articleUrl(value) {
  if (!/^https?:\/\/\S+$/i.test(value)) return null;
  try {
    const url = new URL(value);
    return url.hostname && !url.username && !url.password ? url.href : null;
  } catch {
    return null;
  }
}

function updateInput() {
  const url = articleUrl(input.value.trim());
  if (url) link.href = url;
  else link.removeAttribute("href");
  clear.hidden = !input.value;
  notice.hidden = true;
  for (const example of examples) {
    example.setAttribute("aria-pressed", String(input.value.trim() === example.dataset.url));
  }
}

function formatDate(value) {
  if (!value) return "No date listed";
  if (!/^\d{4}-\d{2}(-\d{2})?$/.test(value)) return value;
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return value;
  return date.toLocaleDateString("en-US", {
    month: "long",
    day: value.length === 10 ? "numeric" : undefined,
    year: "numeric",
    timeZone: "UTC",
  });
}

function renderArticle({ title, authors, publishedAt, bodyText }) {
  demo.querySelector("h2").textContent = title || "Untitled";
  demo.querySelector(".wx-author").textContent = authors?.join(", ") || "No byline";
  demo.querySelector(".wx-date").textContent = formatDate(publishedAt);
  const paragraphs = (bodyText || "No article text found.").split(/\n{2,}/).filter(Boolean);
  demo.querySelector(".wx-body").replaceChildren(...paragraphs.map((text) => {
    const p = document.createElement("p");
    p.textContent = text;
    return p;
  }));

  // Show the same four fields, using the public API's property names.
  const raw = JSON.stringify(arguments[0], null, 2);
  json.innerHTML = esc(raw).replace(/^  (&quot;\w+&quot;):/gm, "  <span>$1</span>:");
  result.scrollTop = 0;
  result.hidden = toggle.hidden = false;
}

async function loadPage(raw, signal) {
  if (!articleUrl(raw)) {
    throw Error("Enter an article URL starting with https:// or http://.");
  }
  const response = await fetch("/api/fetch?url=" + encodeURIComponent(raw), { signal });
  const page = await response.json().catch(() => null);
  if (!response.ok || !page?.html) {
    throw Error(page?.error || "Could not load this article. Try another URL.");
  }
  return { url: articleUrl(page.url) || raw, html: page.html };
}

async function runDemo(example, warmUp = false) {
  pending?.abort();
  pending = new AbortController();
  const { signal } = pending;
  if (example) input.value = example.dataset.url;
  updateInput();
  const raw = input.value.trim();
  const snapshot = Object.hasOwn(sampleHtml, raw) ? sampleHtml[raw] : null;
  $("fetch-url-btn").disabled = true;
  check.setAttribute("hidden", "");
  statusText.textContent = snapshot ? "Loading example…" : "Fetching article…";
  result.setAttribute("aria-busy", "true");
  result.hidden = false;
  toggle.hidden = original.hidden = true;
  try {
    const [{ url, html }] = await Promise.all([
      snapshot ? { url: raw, html: snapshot } : loadPage(raw, signal),
      init("./tiny.bin"),
    ]);
    if (signal.aborted) return;
    statusText.textContent = "Extracting…";
    // Preserve the demo's steady-state timing on first load.
    if (warmUp) await extract(html, { url, mode: "document" });
    if (signal.aborted) return;
    const start = performance.now();
    const article = await extract(html, { url, mode: "document" });
    const ms = performance.now() - start;
    if (signal.aborted) return;
    if (!article.isArticle && !article.bodyText) {
      throw Error("No article found. This page may require JavaScript or a sign-in.");
    }
    renderArticle(article);
    original.href = url;
    original.hidden = false;
    check.removeAttribute("hidden");
    statusText.textContent = "Extracted in " + ms.toFixed(1) + " ms";
  } catch (err) {
    if (signal.aborted) return;
    result.hidden = true;
    statusText.textContent = "No result";
    notice.textContent = err.message || "Could not extract this article.";
    notice.hidden = false;
  } finally {
    if (!signal.aborted) {
      result.setAttribute("aria-busy", "false");
      $("fetch-url-btn").disabled = false;
      pending = null;
    }
  }
}

input.addEventListener("focus", () => input.select());
function onEdit() {
  if (pending) {
    pending.abort();
    pending = null;
    $("fetch-url-btn").disabled = false;
    result.setAttribute("aria-busy", "false");
    result.hidden = true;
    statusText.textContent = "Ready";
  }
  updateInput();
}
input.addEventListener("input", onEdit);
input.addEventListener("paste", (event) => {
  const pasted = event.clipboardData?.getData("text/plain").trim();
  if (!articleUrl(pasted)) return;
  // A pasted article replaces the entire field, even with the caret inside a sample URL.
  event.preventDefault();
  input.value = pasted;
  runDemo();
});
clear.addEventListener("click", () => {
  input.value = "";
  onEdit();
  input.focus();
});
demo.querySelector("form").addEventListener("submit", (event) => {
  event.preventDefault();
  runDemo();
});
for (const example of examples) {
  example.addEventListener("click", () => runDemo(example));
}
toggle.addEventListener("click", () => {
  json.hidden = !json.hidden;
  result.querySelector("dl").hidden = !json.hidden;
  toggle.querySelector("span").textContent = json.hidden ? "View JSON" : "View article";
  toggle.setAttribute("aria-expanded", String(!json.hidden));
  result.scrollTop = 0;
});

runDemo(examples[0], true);
