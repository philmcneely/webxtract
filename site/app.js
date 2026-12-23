import { extract } from "./webxtract.browser.mjs";
import sampleHtml from "./samples/articles.mjs";

const $ = (id) => document.getElementById(id);

const rows = [
  {"name": "Webxtract · rich", "tip": "All three formats together, including images and code blocks.", "featured": true, "all": 75.67, "title": 98.17, "author": 83.39, "date": 96.47, "body": 93.8, "p50": 7.19, "p90": 18.96, "p95": 27.13},
  {"name": "Webxtract · text", "tip": "Extracts plain text, title, authors, and publication date.", "featured": true, "all": 73.49, "title": 97.04, "author": 81.73, "date": 95.0, "body": 90.85, "p50": 4.23, "p90": 10.99, "p95": 14.67},
  {"name": "Firecrawl HTML(Rust)", "featured": false, "all": 8.05, "title": 30.42, "author": 30.4, "date": 71.03, "body": 78.03, "p50": 2.97, "p90": 7.64, "p95": 10.38},
  {"name": "Firecrawl Local", "featured": false, "all": 2.85, "title": 26.9, "author": 26.91, "date": 66.03, "body": 77.32, "p50": 10.77, "p90": 28.43, "p95": 38.05},
  {"name": "Defuddle", "featured": false, "all": 50.67, "title": 87.32, "author": 65.45, "date": 85.0, "body": 91.41, "p50": 120.07, "p90": 334.65, "p95": 424.52},
  {"name": "Trafilatura", "featured": false, "all": 48.32, "title": 78.59, "author": 71.43, "date": 93.09, "body": 91.97, "p50": 18.48, "p90": 44.88, "p95": 64.26},
  {"name": "Readability + jsdom", "featured": false, "all": 31.54, "title": 80.7, "author": 44.02, "date": 71.18, "body": 92.25, "p50": 71.82, "p90": 171.09, "p95": 229.41},
  {"name": "Readability + linkedom", "featured": false, "all": 31.54, "title": 80.7, "author": 44.02, "date": 71.18, "body": 92.25, "p50": 11.73, "p90": 33.23, "p95": 52.06},
];
const accuracy = ["all", "title", "author", "date", "body"].map(key => ({
  key, label: key === "all" ? "All four" : key[0].toUpperCase() + key.slice(1),
  max: 100, ticks: ["0%", "25%", "50%", "75%", "100%"],
}));
const speed = ["p50", "p90", "p95"].map(key => ({
  key, label: key, log: true, logMin: 1, logMax: 1000,
  ticks: ["1 ms", "10 ms", "100 ms", "1 s"],
}));
const sizes = [
  { name: "Webxtract", featured: true, kb: 94.079 },
  { name: "Readability", kb: 11.473 },
  { name: "Defuddle full", kb: 224.324 },
];

function esc(s) {
  return String(s ?? "").replace(/[&<>"']/g, (c) => ({
    "&": "&amp;",
    "<": "&lt;",
    ">": "&gt;",
    '"': "&quot;",
    "'": "&#39;",
  }[c]));
}

function renderGpuChart({ gridId, pillsId, metrics, activeKey, onSelect, rows, higherIsBetter, fmtVal }) {
  const m = metrics.find((x) => x.key === activeKey) || metrics[0];
  $(pillsId).innerHTML = metrics
    .map(
      (x) =>
        `<button class="chart-pill ${x.key === activeKey ? "active" : ""}" data-chart-key="${x.key}" role="tab" aria-selected="${x.key === activeKey}"${x.tip ? ` data-tip="${esc(x.tip)}"` : ""}>${esc(x.label)}</button>`,
    )
    .join("");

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
      let pctW;
      if (m.log) {
        const lo = Math.log10(m.logMin);
        const hi = Math.log10(m.logMax);
        pctW = Math.min(100, Math.max(2, ((Math.log10(Math.max(m.logMin, val)) - lo) / (hi - lo)) * 100));
      } else {
        pctW = val <= 0 ? 0 : Math.min(100, Math.max(0.6, (val / m.max) * 100));
      }
      const labelAttrs = r.tip
        ? `tabindex="0" role="term" data-tip="${esc(r.tip)}" aria-description="${esc(r.tip)}"`
        : `title="${esc(r.name)}"`;
      return `
        <div class="bar-row ${r.featured ? "featured" : ""}">
          <span class="bar-label" ${labelAttrs}>${esc(r.name)}</span>
          <div class="bar-track">
            <div class="bar-fill ${r.featured ? "featured-fill" : ""}" style="width:${pctW.toFixed(2)}%"></div>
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

function chart(id, dataset, metrics, format, higherIsBetter = false) {
  function render(activeKey) {
    renderGpuChart({
      gridId: id + "-grid", pillsId: id + "-pills", metrics, activeKey,
      onSelect: render, rows: dataset, higherIsBetter, fmtVal: format,
    });
  }
  render(metrics[0].key);
}

chart("acc", rows, accuracy, v => v.toFixed(2) + "%", true);
chart("speed", rows, speed, v => v.toFixed(2) + " ms");
chart("size", sizes, [{
  key: "kb", label: "Gzip", max: 240, ticks: ["0", "60", "120", "180", "240 KB"],
}], v => v.toFixed(2) + " KB");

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
const formatSelect = $("demo-formats");
const view = $("demo-view");
let output, loaded;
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

function renderArticle(article) {
  const { title, authors, publishedAt, bodyText } = article;
  demo.querySelector("h2").textContent = title || "Untitled";
  demo.querySelector(".wx-author").textContent = authors?.join(", ") || "No byline";
  demo.querySelector(".wx-date").textContent = formatDate(publishedAt);
  const body = demo.querySelector(".wx-body");
  body.hidden = body.previousElementSibling.hidden = !("bodyText" in article);
  const paragraphs = (bodyText || "No article text found.").split(/\n{2,}/).filter(Boolean);
  body.replaceChildren(...paragraphs.map((text) => {
    const p = document.createElement("p");
    p.textContent = text;
    return p;
  }));

  output = article;
  renderView();
}

function renderView() {
  if (!output) return;
  const fields = view.value === "fields";
  result.querySelector("dl").hidden = !fields;
  json.hidden = fields;
  // Display untrusted markup literally, including in Markdown view.
  json.textContent = fields ? "" : view.value === "json"
    ? JSON.stringify(output, null, 2) : output[view.value];
  result.scrollTop = 0;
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
  original.hidden = true;
  output = null;
  json.textContent = "";
  result.querySelector("dl").hidden = true;
  try {
    const { url, html } = loaded?.raw === raw ? loaded
      : snapshot ? { url: raw, html: snapshot } : await loadPage(raw, signal);
    if (signal.aborted) return;
    loaded = { raw, url, html };
    statusText.textContent = "Extracting…";
    const formats = formatSelect.value.split(",");
    // Preserve the demo's steady-state timing on first load.
    if (warmUp) await extract(html, { url, formats });
    if (signal.aborted) return;
    const start = performance.now();
    const article = await extract(html, { url, formats });
    const ms = performance.now() - start;
    if (signal.aborted) return;
    if (!article.isArticle && !article.bodyText && !article.html && !article.markdown) {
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
view.addEventListener("change", renderView);
formatSelect.addEventListener("change", () => {
  const formats = formatSelect.value.split(",");
  for (const option of view.options) {
    if (["markdown", "html"].includes(option.value)) option.disabled = !formats.includes(option.value);
  }
  view.value = formats.find((format) => format !== "text") || "fields";
  if (input.value.trim()) runDemo();
});

runDemo(examples[0], true);
