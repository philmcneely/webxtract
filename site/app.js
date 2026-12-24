import { extract } from "./webxtract.browser.mjs?v=520eaca775";
import { marked } from "./vendor/marked.esm.js";
import DOMPurify from "./vendor/purify.es.mjs";
import sampleHtml from "./samples/articles.mjs?v=b8a613e085";

const $ = (id) => document.getElementById(id);

const rows = [
  {"name": "Webxtract · Markdown", "tip": "formats: ['markdown'] returns Markdown, metadata and structured media.", "featured": true, "all": 75.67, "title": 98.17, "author": 83.39, "date": 96.47, "body": 93.8, "p50": 7.38, "p90": 21.18, "p95": 29.76},
  {"name": "Webxtract · Text", "tip": "The default returns plain text and article metadata.", "featured": true, "all": 73.49, "title": 97.04, "author": 81.73, "date": 95, "body": 90.85, "p50": 4.02, "p90": 10.8, "p95": 14.78},
  {"name": "Firecrawl HTML (Rust)", "featured": false, "all": 8.05, "title": 30.42, "author": 30.4, "date": 71.03, "body": 78.03, "p50": 3.92, "p90": 9.73, "p95": 12.29},
  {"name": "Firecrawl Local", "featured": false, "all": 2.85, "title": 26.9, "author": 26.91, "date": 66.03, "body": 77.32, "p50": 10.29, "p90": 31.24, "p95": 41.3},
  {"name": "Defuddle", "featured": false, "all": 50.67, "title": 87.32, "author": 65.45, "date": 85, "body": 91.41, "p50": 96.11, "p90": 259.63, "p95": 378.65},
  {"name": "Trafilatura", "featured": false, "all": 48.32, "title": 78.59, "author": 71.43, "date": 93.09, "body": 91.97, "p50": 21.81, "p90": 69.31, "p95": 101.51},
  {"name": "Readability + jsdom", "featured": false, "all": 31.54, "title": 80.7, "author": 44.02, "date": 71.18, "body": 92.25, "p50": 71.29, "p90": 204.7, "p95": 264.33},
  {"name": "Readability + linkedom", "featured": false, "all": 31.54, "title": 80.7, "author": 44.02, "date": 71.18, "body": 92.25, "p50": 13.91, "p90": 42.09, "p95": 63.47},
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
  { name: "Webxtract", featured: true, kb: 99.836 },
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
        `<button class="chart-pill ${x.key === activeKey ? "active" : ""}" data-chart-key="${x.key}" role="tab" aria-selected="${x.key === activeKey}">${esc(x.label)}</button>`,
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
let installTimer;
$("copy-install").addEventListener("click", async () => {
  const feedback = $("install-feedback");
  try {
    await navigator.clipboard.writeText($("install-command").textContent);
    feedback.textContent = "Copied!";
  } catch {
    feedback.textContent = "Copy failed";
  }
  feedback.classList.add("visible");
  clearTimeout(installTimer);
  installTimer = setTimeout(() => {
    feedback.classList.remove("visible");
    feedback.textContent = "Copy";
  }, 1500);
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
const views = [...demo.querySelectorAll("button[data-view]")];
const result = demo.querySelector(".wx-result");
const reader = result.querySelector("article");
const articleHeader = reader.querySelector("header");
const source = $("demo-source");
const copy = $("copy-output");
const frontmatter = $("frontmatter");
let output, pending, editTimer, copyTimer;
let displayedSource = "";

function articleUrl(value) {
  if (!/^https?:\/\/\S+$/i.test(value)) return null;
  try {
    const url = new URL(value);
    return url.hostname && !url.username && !url.password ? url.href : null;
  } catch {
    return null;
  }
}

function updateInput(selectedExample) {
  const url = articleUrl(input.value.trim());
  if (url) link.href = url;
  else link.removeAttribute("href");
  clear.hidden = !input.value;
  notice.hidden = true;
  for (const example of examples) {
    example.setAttribute("aria-pressed", String(example === selectedExample));
  }
}

function formatDate(value) {
  if (!value) return "";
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

// Both renderers handle content from arbitrary sites. Only insert a sanitized
// fragment, and resolve relative links against the article, never the demo.
function renderBody(markup, url) {
  const fragment = DOMPurify.sanitize(markup, {
    RETURN_DOM_FRAGMENT: true,
    ALLOWED_TAGS: [
      "article", "section", "div", "span", "p", "br", "hr", "h1", "h2", "h3", "h4", "h5", "h6",
      "a", "em", "strong", "b", "i", "u", "s", "del", "mark", "sub", "sup", "small", "q", "cite",
      "ul", "ol", "li", "dl", "dt", "dd", "pre", "code", "kbd", "blockquote", "figure", "figcaption",
      "img", "table", "thead", "tbody", "tfoot", "tr", "th", "td", "caption", "details", "summary",
    ],
    ALLOWED_ATTR: ["href", "src", "alt", "title", "colspan", "rowspan", "start"],
    ALLOW_DATA_ATTR: false,
    ALLOW_ARIA_ATTR: false,
  });
  for (const node of fragment.querySelectorAll("a, img")) {
    const image = node.localName === "img";
    const attr = image ? "src" : "href";
    const value = node.getAttribute(attr);
    const target = value && URL.canParse(value, url) && articleUrl(new URL(value, url).href);
    if (!target) {
      node.removeAttribute(attr);
      if (image) node.replaceWith(node.alt);
      continue;
    }
    if (image) {
      node.loading = "lazy";
      node.referrerPolicy = "no-referrer";
      node.addEventListener("error", () => node.replaceWith(node.alt), { once: true });
    } else {
      node.target = "_blank";
      node.rel = "noopener noreferrer";
    }
    node.setAttribute(attr, target);
  }
  return fragment;
}

const articleKeys = new Set(["title", "authors", "publishedAt", "bodyText", "markdown", "html", "footnotes"]);
const jsonPriority = [
  "modelVersion", "title", "titleConfidence",
  "publishedAt", "publishedAtRaw", "publishedAtConfidence",
  "authors", "authorConfidences", "bylineConfidence", "authorPresence",
  "description", "wordCount", "bodyConfidence", "bodyText", "markdown", "html",
];

function orderedFields(article) {
  // Order the demo only. Keep every field, including nested publisher metadata.
  const { bodyBlockIds, ...fields } = article;
  const first = Object.fromEntries(jsonPriority.map(key => [key, fields[key]]));
  return { ...first, ...fields, bodyBlockIds };
}

// Only top-level output fields with a visible counterpart can jump to the reader.
function previewTargets(article) {
  const targets = new Map([
    ["title", reader.querySelector("header h2 span")],
    ["authors", reader.querySelector(".wx-author")],
    ["publishedAt", reader.querySelector(".wx-date")],
    ["bodyText", body],
    ["markdown", body],
    ["html", body],
  ]);
  if (article.publishedAtRaw) targets.set("publishedAtRaw", targets.get("publishedAt"));
  if (article.author) targets.set("author", targets.get("authors"));
  if (article.published) targets.set("published", targets.get("publishedAt"));
  if (article.codeBlocks?.length) targets.set("codeBlocks", body.querySelector("pre"));
  return targets;
}

let selectedField;
function clearField() {
  if (!selectedField) return;
  const { row, target, shortcut } = selectedField;
  row.classList.remove("is-linked");
  target.classList.remove("field-highlight");
  shortcut?.removeAttribute("aria-current");
  selectedField = null;
}

function showField(row, target) {
  if (!target.isConnected) return;
  clearField();
  const key = row.closest(".json-field")?.dataset.key;
  const shortcut = key && jumps.querySelector('[data-key="' + key + '"]');
  selectedField = { row, target, shortcut };
  row.classList.add("is-linked");
  target.classList.add("field-highlight");
  shortcut?.setAttribute("aria-current", "true");
  // A source hover must never pull the text out from under the pointer.
  const rect = target.getBoundingClientRect();
  const offset = rect.top - reader.getBoundingClientRect().top;
  if (!key) {
    // Wide tables and code blocks scroll horizontally inside the article.
    const container = target.parentElement?.closest("table, pre");
    if (container && container.scrollWidth > container.clientWidth) {
      const bounds = container.getBoundingClientRect();
      if (rect.left < bounds.left || rect.width >= bounds.width) container.scrollLeft += rect.left - bounds.left;
      else if (rect.right > bounds.right) container.scrollLeft += rect.right - bounds.right;
    }
    if (offset < 4 || (offset + rect.height > reader.clientHeight - 4 && offset > 24)) {
      reader.scrollTop += offset - 20;
      mirrored.set(reader, reader.scrollTop);
    }
    return;
  }
  reader.scrollTop = target.closest("header") ? 0 : reader.scrollTop + offset - 24;
}

function linkField(control, row, target) {
  const show = event => {
    if (event.type === "click") event.stopPropagation();
    showField(row, target);
  };
  control.addEventListener("pointerover", event => {
    if (event.pointerType !== "mouse") return;
    event.stopPropagation();
    if (selectedField?.row !== row) show(event);
  });
  control.addEventListener("click", show);
  control.addEventListener("focusin", show);
}

function linkItem(field, key, target, label) {
  const button = document.createElement("button");
  button.type = "button";
  button.className = "json-key";
  button.textContent = key.textContent;
  button.setAttribute("aria-label", label);
  key.replaceWith(button);
  linkField(field, field, target);
}

// Consume matching elements in document order, including repeated URLs and formulas.
function matchItems(nodes, key) {
  const matches = new Map();
  for (const node of nodes) {
    const value = key(node);
    if (!matches.has(value)) matches.set(value, []);
    matches.get(value).push(node);
  }
  return value => matches.get(value)?.shift();
}

function chartTargets(charts) {
  const lists = matchItems(body.querySelectorAll("ul"), list =>
    JSON.stringify(Array.from(list.children, li => li.textContent.trim())));
  let extra;
  return charts.map((chart, index) => {
    const panel = document.createElement("section");
    panel.className = "wx-chart";
    let list = lists(JSON.stringify(chart.points));
    if (list) {
      let start = list;
      const labels = list.previousElementSibling;
      if (labels?.matches("p") && /^(Axes|Labels|Series):/.test(labels.textContent)) start = labels;
      const heading = start.previousElementSibling;
      if (chart.title && heading?.matches("p,h2,h3,h4") && heading.textContent.startsWith(chart.title)) start = heading;
      start.before(panel);
      while (panel.nextElementSibling !== list) panel.append(panel.nextElementSibling);
    } else {
      // Inactive chart panels are available in JSON but absent from the cleaned HTML.
      if (!extra) {
        extra = document.createElement("section");
        const label = document.createElement("h2");
        label.textContent = "Additional charts";
        extra.append(label);
        body.append(extra);
      }
      extra.append(panel);
      const heading = document.createElement("h3");
      heading.textContent = chart.title || "Chart " + (index + 1);
      panel.append(heading);
      for (const [name, values] of [["Axes", chart.axes], ["Series", chart.series]]) {
        if (!values.length) continue;
        const text = document.createElement("p");
        text.textContent = name + ": " + values.join(", ");
        panel.append(text);
      }
      list = document.createElement("ul");
      for (const point of chart.points) {
        const li = document.createElement("li");
        li.textContent = point;
        list.append(li);
      }
    }
    panel.append(list);
    return panel;
  });
}

function itemTargets(article) {
  const targets = new Map();
  if (article.footnotes?.length) {
    targets.set("footnotes", body.querySelectorAll(":scope > section:last-child > ol > li"));
  }
  if (article.images?.length) {
    const image = matchItems(body.querySelectorAll("img"), img => img.src);
    targets.set("images", article.images.map(({ src }) =>
      src && URL.canParse(src, output.url) && image(new URL(src, output.url).href)));
  }
  if (article.embeds?.length) {
    // Rendered embed labels vary by provider. Match the resolved URL instead.
    const player = matchItems(body.querySelectorAll("a[href]"), a => a.href);
    targets.set("embeds", article.embeds.map(({ src }) => {
      if (!URL.canParse(src, output.url)) return;
      const url = new URL(src, output.url);
      const link = player(url.href);
      if (link?.textContent.trim() === "▶") link.textContent = "▶ " + url.hostname.replace(/^www\./, "") + url.pathname + url.search;
      return link;
    }));
  }
  if (article.equations?.length) {
    const math = matchItems(body.querySelectorAll("span"), span => span.textContent.trim());
    targets.set("equations", article.equations.map(({ latex, display }) =>
      math(display ? "$$\n" + latex + "\n$$" : "$" + latex + "$")));
  }
  if (article.charts?.length) targets.set("charts", chartTargets(article.charts));
  return targets;
}

const itemNames = { images: "image", embeds: "embed", footnotes: "footnote", equations: "equation", charts: "chart" };

function renderItems(name, values, targets, comma) {
  const fragment = highlightField(JSON.stringify(name) + ": [");
  values.forEach((item, index) => {
    const field = document.createElement("span");
    const json = JSON.stringify(item, null, 2).replaceAll("\n", "\n  ");
    field.append(highlightField("  " + json + (index < values.length - 1 ? "," : "")));
    const target = targets[index];
    const key = field.querySelector(".json-key");
    if (target && key) {
      let control = field;
      if (name === "images" || name === "embeds") {
        // Only the src key and URL are interactive, leaving alt text independent.
        control = document.createElement("span");
        const value = key.nextElementSibling;
        key.before(control);
        control.append(key, key.nextSibling, value);
      }
      control.className = "json-item";
      const detail = item.alt || item.title;
      linkItem(control, key, target, "Show " + itemNames[name] + " " + (index + 1) + (detail ? ": " + detail : ""));
      if (name === "charts") {
        const points = target.querySelectorAll(":scope > ul > li");
        let token = [...field.querySelectorAll(".json-key")].find(k => k.textContent === '"points"');
        for (const point of points) {
          token = token?.nextElementSibling;
          if (!token?.matches(".json-string")) break;
          token.classList.add("json-point");
          linkField(token, token, point);
        }
      }
    }
    fragment.append("\n", field);
  });
  fragment.append("\n]" + comma);
  return fragment;
}

function highlightField(json, row, target) {
  const tokens = /"(?:\\.|[^"\\])*"|-?\d+(?:\.\d+)?(?:e[+-]?\d+)?|true|false|null/gi;
  const fragment = document.createDocumentFragment();
  let end = 0;
  for (const match of json.matchAll(tokens)) {
    const value = match[0];
    fragment.append(json.slice(end, match.index));
    end = match.index + value.length;
    const linked = match.index === 0 && target;
    const span = document.createElement(linked ? "button" : "span");
    if (linked) {
      span.type = "button";
      span.title = "Show " + row.dataset.key + " in the preview";
      linkField(span, row, target);
    }
    span.className = value.startsWith('"') ? (json[end] === ":" ? "json-key" : "json-string")
      : /^[-\d]/.test(value) ? "json-number" : "json-literal";
    if (match.index === 0 && articleKeys.has(value.slice(1, -1))) {
      span.classList.add("json-primary");
    }
    span.textContent = value;
    fragment.append(span);
  }
  fragment.append(json.slice(end));
  return fragment;
}

const sourcePane = source.parentElement;
const body = reader.querySelector(".wx-body");
const jumps = $("json-jumps");
const folds = new ResizeObserver(entries => {
  // Measure actual wrapped lines, including after a font or viewport change.
  for (const { target } of entries) {
    const button = target.previousElementSibling;
    button.hidden = button.getAttribute("aria-expanded") !== "true"
      && target.scrollHeight <= target.clientHeight + 1;
  }
});

function scrollToField(row) {
  sourcePane.scrollTop += row.getBoundingClientRect().top - sourcePane.getBoundingClientRect().top;
}

function setExpanded(toggle, key, expanded) {
  toggle.setAttribute("aria-expanded", String(expanded));
  const content = toggle.nextElementSibling;
  if (content && Object.hasOwn(itemNames, key)) {
    for (const [index, item] of content.querySelectorAll(".json-item").entries()) {
      item.inert = !expanded && index > 0;
    }
  }
  toggle.title = (expanded ? "Collapse " : "Expand ") + key;
  toggle.setAttribute("aria-label", toggle.title);
}

function jumpToField(key) {
  const row = source.querySelector('[data-key="' + key + '"]');
  if (!row) return;
  const firstItem = row.querySelector(".json-item button");
  if (firstItem) setExpanded(row.querySelector("button"), key, true);
  row.focus({ preventScroll: true });
  scrollToField(row);
  if (firstItem) {
    firstItem.click();
    return;
  }
  const target = previewTargets(output.article).get(key);
  if (target) showField(row, target);
}

result.addEventListener("keydown", event => {
  if (event.key === "Escape") clearField();
});

for (const button of jumps.children) {
  button.addEventListener("click", () => jumpToField(button.dataset.key));
}

function renderJson(article, highlight) {
  const targets = previewTargets(article);
  const items = itemTargets(article);
  const fragment = document.createDocumentFragment();
  const entries = Object.entries(orderedFields(article)).filter(([, value]) => value !== undefined);
  fragment.append("{");
  entries.forEach(([key, value], index) => {
    const row = document.createElement("span");
    row.className = "json-field";
    row.dataset.key = key;
    row.tabIndex = -1;
    const content = document.createElement("span");
    content.className = "json-value";
    const comma = index === entries.length - 1 ? "" : ",";
    // Keep long article strings out of layout until expanded. Copy uses the full result.
    const abbreviated = typeof value === "string" && value.length > 1024;
    function displayValue(expanded) {
      const shown = abbreviated && !expanded ? value.slice(0, 1024) + "…" : value;
      const json = JSON.stringify(key) + ": " + JSON.stringify(shown, null, 2) + comma;
      content.replaceChildren(highlightField(json, row, targets.get(key)));
    }
    if (items.has(key)) content.append(renderItems(key, value, items.get(key), comma));
    else displayValue(false);

    const toggle = document.createElement("button");
    toggle.type = "button";
    toggle.hidden = true;
    row.append(toggle, content);
    setExpanded(toggle, key, false);
    toggle.addEventListener("click", () => {
      const expand = toggle.getAttribute("aria-expanded") !== "true";
      setExpanded(toggle, key, expand);
      if (!expand && row.contains(selectedField?.row)) clearField();
      if (abbreviated) displayValue(expand);
      if (!expand && row.getBoundingClientRect().top < sourcePane.getBoundingClientRect().top) {
        scrollToField(row);
      }
    });
    folds.observe(content);
    fragment.append("\n  ", row);
  });
  fragment.append("\n}");
  source.append(fragment);
  // Highlight the example without moving focus or scrolling the JSON past its opening rows.
  const target = targets.get(highlight);
  if (target) {
    const row = source.querySelector('[data-key="' + highlight + '"]');
    if (row) showField(row, target);
  }
  for (const button of jumps.children) {
    const matches = items.get(button.dataset.key);
    if (Object.hasOwn(itemNames, button.dataset.key)) button.hidden = !matches || !Array.from(matches).some(Boolean);
    button.disabled = article[button.dataset.key] === undefined;
  }
}

// The library returns body fragments. Compose a complete article for the demo and Copy.
function articleHtml(article) {
  // Serialize text nodes for escaping, without leaking the demo's CSS classes.
  const header = document.createElement("header");
  for (const field of articleHeader.children) {
    if (!field.hidden && field.textContent) header.append(field.cloneNode(true));
  }
  for (const el of header.querySelectorAll("[class]")) el.removeAttribute("class");
  return (header.children.length ? header.outerHTML + "\n" : "") + (article.html || "");
}

const htmlBlocks = new Set("header article section div p h1 h2 h3 h4 h5 h6 blockquote ul ol li dl dt dd figure figcaption table caption thead tbody tfoot tr th td pre details summary svg".split(" "));
const sourceAnchors = new Map();
const sourceTargets = new WeakMap();

function linkSource(span, target) {
  if (!target) return;
  span.classList.add("source-linked");
  sourceTargets.set(span, target);
  if (!sourceAnchors.has(target)) sourceAnchors.set(target, span);
}

function highlightSource(event) {
  if (result.dataset.view === "json") return;
  const span = event.target.closest(".source-linked");
  const target = sourceTargets.get(span);
  if (target && span !== selectedField?.row) showField(span, target);
  else if (!target) clearField();
}
source.addEventListener("pointermove", highlightSource);
source.addEventListener("click", highlightSource);
source.addEventListener("pointerleave", () => {
  if (result.dataset.view !== "json") clearField();
});

const markdownTags = {
  paragraph: "p", blockquote: "blockquote", list_item: "li", code: "pre", codespan: "code",
  link: "a", image: "img", strong: "strong", em: "em", del: "del", table: "table", hr: "hr",
};

// Use the same tokens as the preview. Leave punctuation and plain text inside
// the enclosing span so the most specific element under the pointer wins.
function renderMarkdownTokens(parent, raw, tokens, preview) {
  // Inline HTML wrappers around Wikipedia citations are separate Markdown tokens.
  const nodes = Array.from(preview.children).flatMap(el =>
    el.matches("sup, sub") ? [...el.children] : el);
  const next = matchItems(nodes, el => el.localName);
  let offset = 0;
  for (const token of tokens) {
    const tag = token.type === "heading" ? "h" + token.depth
      : token.type === "list" ? (token.ordered ? "ol" : "ul") : markdownTags[token.type];
    const target = token.target || (tag && next(tag));
    let text = token.raw;
    if (!text) continue;
    let start = raw.indexOf(text, offset);
    // Marked normalizes indentation and quote prefixes. Locate the original
    // lines without changing any of the displayed or copied Markdown.
    if (start < 0 && text.trim()) {
      const lines = text.trim().split("\n");
      start = raw.indexOf(lines[0], offset);
      if (start < 0) continue;
      let end = start + lines[0].length;
      for (const line of lines.slice(1)) {
        const index = raw.indexOf(line.trim(), end);
        if (index < 0) break;
        end = index + line.trim().length;
      }
      text = raw.slice(start, end);
    }
    if (start < 0) continue;
    if (start > offset) parent.append(raw.slice(offset, start));
    offset = start + text.length;
    if (!target && !token.tokens) {
      parent.append(text);
      continue;
    }
    const span = document.createElement("span");
    linkSource(span, target);
    let children = token.items || token.tokens;
    if (target && token.type === "table") {
      const cells = target.querySelectorAll("th, td");
      children = [token.header, ...token.rows].flat().map((cell, index) => ({
        raw: cell.text.replaceAll("|", "\\|"), tokens: cell.tokens, target: cells[index],
      }));
    }
    if (children?.length) renderMarkdownTokens(span, text, children, target || preview);
    else span.textContent = text;
    parent.append(span);
  }
  if (offset < raw.length) parent.append(raw.slice(offset));
}

function renderMarkdownSource(article, tokens) {
  if (frontmatter.checked) {
    const yaml = document.createElement("span");
    yaml.className = "wx-yaml";
    yaml.textContent = output.header;
    source.append(yaml);
    renderMarkdownTokens(source, article.markdown || "", tokens, body);
    return;
  }
  const literal = text => text.replace(/\s+/g, " ").replace(/[\\`*_{}\[\]<>#|~&$]/g, "\\$&");
  const appendField = (field, prefix = "") => {
    const span = document.createElement("span");
    span.textContent = prefix + literal(field.textContent);
    linkSource(span, field);
    source.append(span);
  };
  if (article.title) appendField(articleHeader.querySelector("h2"), "# ");
  const fields = articleHeader.querySelectorAll(".wx-author, .wx-date");
  fields.forEach((field, index) => {
    if (source.hasChildNodes()) source.append(index ? " · " : "\n\n");
    appendField(field);
  });
  if (article.markdown && source.hasChildNodes()) source.append("\n\n");
  renderMarkdownTokens(source, article.markdown || "", tokens, body);
}

function renderHtmlSource(html) {
  const fragment = document.createDocumentFragment();
  const stack = [];
  // Match repeated tags by occurrence. The header is outside the preview body wrapper.
  const metadata = [...articleHeader.querySelectorAll("*")].filter(el => !el.hidden && el.textContent);
  const nodes = [articleHeader, ...metadata, ...body.querySelectorAll("*")];
  const nextElement = matchItems(nodes, el => el.localName);
  let line, depth = 0, verbatim = false;

  function append(text, kind) {
    if (!line) {
      line = document.createElement("span");
      line.className = "html-line";
      line.style.setProperty("--depth", Math.min(depth, 8));
      fragment.append(line);
    }
    if (!kind) return line.append(text);
    const token = document.createElement("span");
    token.className = "html-" + kind;
    token.textContent = text;
    line.append(token);
    return token;
  }

  // The extractor emits quoted attributes and escaped text, including in code blocks.
  const tags = /<(\/?)([a-z][\w:-]*)((?:[^>"']|"[^"]*"|'[^']*')*)>/gi;
  let end = 0;
  for (const match of html.matchAll(tags)) {
    const [raw, closing, name, attrs] = match;
    const text = html.slice(end, match.index);
    if (text && (verbatim || text.trim() || (line && !text.includes("\n")))) {
      const lines = text.split("\n");
      lines.forEach((part, index) => {
        if (index) line = null;
        if (part.trim()) linkSource(append(part, "text"), stack.at(-1)?.target);
        else append(part);
      });
    }
    end = match.index + raw.length;
    const block = htmlBlocks.has(name);
    const standalone = name === "img" || name === "hr" || (name === "a" && attrs.length > 36);
    const empty = /^(br|hr|img|wbr)$/.test(name) || raw.endsWith("/>");
    const opening = closing ? stack.pop() : null;
    const target = closing ? opening?.target : nextElement(name);
    if (closing) {
      if (opening?.multiline) {
        depth--;
        line = null;
      }
      if (name === "pre") verbatim = false;
    } else if (!verbatim && (block || standalone)) {
      line = null;
    }

    const tag = append((closing ? "</" : "<") + name, "tag");
    for (const part of attrs.match(/"[^"]*"|'[^']*'|[\w:-]+|[^\w:"'-]+/g) || []) {
      const attr = document.createElement("span");
      attr.className = /^["']/.test(part) ? "html-value" : /^\w/.test(part) ? "html-attr" : "html-punctuation";
      attr.textContent = part;
      tag.append(attr);
    }
    tag.append(">");
    linkSource(tag, name === "br" ? target?.parentElement : target);

    if (!closing && !empty) {
      const next = html.slice(end, end + 72).indexOf("<");
      const short = next >= 0 && html.startsWith("</" + name + ">", end + next);
      const multiline = block && !verbatim && name !== "pre" && !short;
      stack.push({ multiline, target });
      if (multiline) {
        depth++;
        line = null;
      }
      if (name === "pre") verbatim = true;
    } else if (!verbatim && (block || standalone || name === "br")) {
      line = null;
    }
  }
  if (html.slice(end).trim()) append(html.slice(end));
  source.append(fragment);
}

const exampleInset = 22;
let scrollMap;
const mirrored = new Map();

// A percentage alone drifts across images, code and long links. Match visible
// blocks to their source text, then interpolate between successive matches.
function measureScrollMap() {
  const leftMax = sourcePane.scrollHeight - sourcePane.clientHeight;
  const rightMax = reader.scrollHeight - reader.clientHeight;
  const points = [[0, 0]];
  if (!leftMax || !rightMax || !source.firstChild) return points;
  // Align the passage at the center of each viewport, including stacked panes.
  const center = pane => pane.getBoundingClientRect().top + pane.clientHeight / 2 - pane.scrollTop;
  const leftOrigin = center(sourcePane);
  const rightOrigin = center(reader);
  for (const block of body.querySelectorAll([...htmlBlocks].join(","))) {
    const anchor = sourceAnchors.get(block);
    if (!anchor) continue;
    const left = anchor.getBoundingClientRect().top - leftOrigin;
    const right = block.getBoundingClientRect().top - rightOrigin;
    const prev = points.at(-1);
    if (left > prev[0] + 32 && right > prev[1] + 32 && left < leftMax - 32 && right < rightMax - 32) {
      points.push([left, right]);
    }
  }
  points.push([leftMax, rightMax]);
  return points;
}

const resize = new ResizeObserver(() => { scrollMap = null; });
for (const element of [sourcePane, reader, body, source]) resize.observe(element);

function syncScroll(event) {
  if (!output || !["markdown", "html"].includes(result.dataset.view)) return;
  const from = event.currentTarget;
  const top = from.scrollTop;
  // Ignore the event from our own write, but allow immediate direction changes.
  const previous = mirrored.get(from);
  mirrored.delete(from);
  if (previous === top) return;
  // Browser scroll anchoring can move the reader as images above the example
  // load. If the highlighted block stayed in place, leave its source alone.
  if (from === reader && selectedField) {
    const offset = selectedField.target.getBoundingClientRect().top - reader.getBoundingClientRect().top;
    if (Math.abs(offset - exampleInset) < 1) return;
  }
  const i = from === sourcePane ? 0 : 1;
  const to = i === 0 ? reader : sourcePane;
  const points = scrollMap ??= measureScrollMap();
  if (points.length < 2) return;
  let k = 1;
  while (k < points.length - 1 && points[k][i] < top) k++;
  const a = points[k - 1], b = points[k];
  const fraction = (top - a[i]) / (b[i] - a[i]);
  // scrollTop can be fractional while scrollHeight and clientHeight are rounded.
  to.scrollTop = top >= points.at(-1)[i] - 1
    ? to.scrollHeight
    : a[1 - i] + fraction * (b[1 - i] - a[1 - i]);
  mirrored.set(to, to.scrollTop);
}
sourcePane.addEventListener("scroll", syncScroll);
reader.addEventListener("scroll", syncScroll);

// Open the complete article at the feature named by the example. Keep both
// panes independently positioned until the reader starts scrolling.
function revealExample(view, focus) {
  if (!focus) return;
  const markdownBlock = focus === "blockquote" || focus === "pre";
  // Open focused Markdown examples at the block even when YAML is enabled.
  if (view === "markdown" && frontmatter.checked && !markdownBlock) return;
  if (view === "json") {
    const key = focus === "img" ? "images" : focus;
    if (Object.hasOwn(itemNames, key)) jumpToField(key);
    return;
  }
  const target = body.querySelector(focus === "footnotes" ? "section:last-child" : focus);
  if (!target) return;
  if (view === "preview") {
    reader.scrollTop += target.getBoundingClientRect().top - reader.getBoundingClientRect().top - exampleInset;
    return;
  }
  const anchor = sourceAnchors.get(target);
  if (!anchor) return;
  for (const [pane, item] of [[sourcePane, anchor], [reader, target]]) {
    pane.scrollTop += item.getBoundingClientRect().top - pane.getBoundingClientRect().top - exampleInset;
    mirrored.set(pane, pane.scrollTop);
  }
  if (markdownBlock || focus === "table") showField(anchor, target);
}

function renderView(view) {
  clearField();
  scrollMap = null;
  mirrored.clear();
  result.dataset.view = view;
  for (const button of views) button.setAttribute("aria-pressed", String(button.dataset.view === view));
  if (!output) return;
  const { article, url } = output;
  const preview = view === "preview";
  const json = view === "json";
  jumps.hidden = !json;
  frontmatter.closest("label").hidden = view !== "markdown";
  folds.disconnect();
  result.querySelector(".wx-source").hidden = preview;
  result.querySelector(".wx-preview .wx-caption").hidden = preview;
  copy.textContent = "Copy";
  sourceAnchors.clear();
  source.replaceChildren();
  const title = document.createElement("span");
  title.textContent = article.title || "Untitled";
  const heading = articleHeader.querySelector("h2");
  heading.replaceChildren(json ? title : title.textContent);
  heading.hidden = !article.title && !json && !preview;
  const byline = articleHeader.querySelector(".wx-byline");
  byline.replaceChildren();
  for (const [name, value] of [
    ["author", article.authors?.join(", ")],
    ["date", formatDate(article.publishedAt)],
  ]) {
    if (!value && !json) continue;
    const item = document.createElement(name === "date" && value ? "time" : "span");
    if (item.localName === "time") item.dateTime = article.publishedAt;
    item.className = "wx-" + name;
    if (!value) item.classList.add("wx-missing");
    item.textContent = value || "No " + name + " found";
    if (byline.hasChildNodes()) byline.append("  ·  ");
    byline.append(item);
  }
  const tokens = view === "markdown" ? marked.lexer(article.markdown || "") : null;
  const markup = tokens ? marked.parser(tokens) : article.html;
  body.replaceChildren(markup ? renderBody(markup, url) : article.bodyText || "No article text found.");
  reader.scrollTop = 0;
  displayedSource = view === "html" ? articleHtml(article) : "";

  if (!preview) {
    $("source-label").textContent = json ? "JSON" : view === "html" ? "HTML source" : "Markdown source";
    if (json) renderJson(article, output.jsonHighlight);
    else if (view === "html") renderHtmlSource(displayedSource);
    else {
      renderMarkdownSource(article, tokens);
      displayedSource = source.textContent;
    }
    sourcePane.scrollTop = 0;
  }
  result.hidden = false;
  if (view === "html" && output.htmlHighlight === "title") {
    const text = source.querySelector(".html-text");
    if (sourceTargets.get(text) === heading) showField(text, heading);
  }
  revealExample(view, output.focus);
}

for (const button of views) {
  button.addEventListener("click", () => renderView(button.dataset.view));
}
frontmatter.addEventListener("change", () => renderView("markdown"));
copy.addEventListener("click", async () => {
  try {
    const text = result.dataset.view === "json"
      ? JSON.stringify(orderedFields(output.article), null, 2)
      : displayedSource;
    await navigator.clipboard.writeText(text);
    copy.textContent = "Copied";
  } catch {
    copy.textContent = "Copy failed";
  }
  clearTimeout(copyTimer);
  copyTimer = setTimeout(() => copy.textContent = "Copy", 1500);
});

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

function resetDemo(selectedExample) {
  clearTimeout(editTimer);
  pending?.abort();
  pending = null;
  output = null;
  original.hidden = true;
  original.removeAttribute("href");
  updateInput(selectedExample);
  result.hidden = true;
  result.setAttribute("aria-busy", "false");
  check.setAttribute("hidden", "");
  statusText.textContent = input.value ? "Ready" : "Paste an article URL";
}

async function runDemo(example, initialLoad = false) {
  resetDemo(example);
  if (example) renderView(example.dataset.open);
  const raw = input.value.trim();
  if (!raw) return;
  const snapshot = Object.hasOwn(sampleHtml, raw) ? sampleHtml[raw] : null;
  pending = new AbortController();
  const { signal } = pending;
  statusText.textContent = example || snapshot ? "Loading example…" : "Fetching article…";
  result.setAttribute("aria-busy", "true");
  result.hidden = false;
  try {
    // Only user-entered URLs may fall back to the live fetch endpoint.
    if (example && !snapshot) throw Error("This example is missing its bundled HTML.");
    const { url, html } = snapshot ? { url: raw, html: snapshot } : await loadPage(raw, signal);
    if (signal.aborted) return;
    statusText.textContent = "Extracting…";
    // Cache both parts once. Only the Markdown source and Copy use the YAML.
    const options = { url, formats: ["text", "markdown", "html"], frontmatter: true };
    if (initialLoad) await extract(html, options);
    if (signal.aborted) return;
    const start = performance.now();
    const article = await extract(html, options);
    const ms = performance.now() - start;
    if (signal.aborted) return;
    const boundary = "\n---\n\n";
    const split = article.markdown.indexOf(boundary);
    const header = split < 0 ? "" : article.markdown.slice(0, split + boundary.length);
    article.markdown = article.markdown.slice(header.length);
    if (!article.isArticle && !article.bodyText && !article.html && !article.markdown) {
      throw Error("No article found. This page may require JavaScript or a sign-in.");
    }
    output = {
      article, url, header,
      focus: initialLoad ? null : example?.dataset.focus,
      htmlHighlight: example?.dataset.htmlHighlight,
      jsonHighlight: example?.dataset.highlight,
    };
    result.setAttribute("aria-busy", "false");
    renderView(result.dataset.view);
    original.href = url;
    original.hidden = false;
    check.removeAttribute("hidden");
    statusText.textContent = "Extracted in " + ms.toFixed(1) + " ms";
  } catch (err) {
    if (signal.aborted) return;
    result.setAttribute("aria-busy", "false");
    result.hidden = true;
    statusText.textContent = "No result";
    notice.textContent = err.message || "Could not extract this article.";
    notice.hidden = false;
  } finally {
    if (!signal.aborted) pending = null;
  }
}

input.addEventListener("focus", () => input.select());
input.addEventListener("input", () => {
  resetDemo();
  if (articleUrl(input.value.trim())) editTimer = setTimeout(runDemo, 600);
});
input.addEventListener("paste", (event) => {
  const pasted = event.clipboardData?.getData("text/plain").trim();
  if (!pasted) return;
  event.preventDefault();
  input.value = pasted;
  runDemo();
});
clear.addEventListener("click", () => {
  input.value = "";
  resetDemo();
  input.focus();
});
demo.querySelector("form").addEventListener("submit", (event) => {
  event.preventDefault();
  runDemo();
});
for (const example of examples) {
  example.addEventListener("click", () => {
    input.value = example.dataset.url;
    runDemo(example);
  });
}

const defaultExample = demo.querySelector("[data-default]");
input.value = defaultExample.dataset.url;
runDemo(defaultExample, true);
