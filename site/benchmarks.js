import { datasets, newsXLM } from "./benchmark-data.js?v=36a371134d";

const section = document.querySelector(".body-comparison");
const table = section.querySelector(".scores");
const description = section.querySelector(".metric-description");
const engines = Object.keys(datasets[0].simple);
const metrics = {
  f1: ["Mean F1", "Missing text and extra clutter lower the score. Empty results score zero. Higher is better."],
  p50: ["Latency p50", "Median time to extract one page, including parsing and conversion. Lower is better."],
  p95: ["Latency p95", "95% of pages finished in this time or less. Lower is better."],
};
const count = n => n.toLocaleString("en-US");
const isTime = key => key === "p50" || key === "p95";

const webMain = "https://huggingface.co/datasets/opendatalab/WebMainBench/blob/5da0972e9b58d0c7891ae75053ced97c268f52e3/";
const sources = {
  "WebMainBench · English": webMain + "WebMainBench_545.jsonl",
  "WebMainBench · Chinese": webMain + "webmainbench.jsonl",
  "Chinese financial news": "https://github.com/wwwxmu/Dataset-for-web-main-content-extraction/tree/3ee3b06afbf0ccccf02114fcc1ce84651fe4425e",
  WCXB: "https://github.com/Murrough-Foley/web-content-extraction-benchmark/tree/c039d5ee9f5a3a984a0e167e63aacd04e76e78a9",
  "Engineering blogs": "https://github.com/taehnkim/webxtract/blob/52df4931518d7c317cb674b1833a4af27a9f3951/benchmarks/engineering-blogs/engineering-blogs.jsonl.gz",
  Newspaper: "https://github.com/codelucas/newspaper/tree/2db8aa8adc9ac91516adc2368c9c794de75b6421/tests/data",
  NewsXLM: "https://huggingface.co/datasets/ispras-crawlers/newsxlm/tree/e7b3dc65f564959869008b9968ad726ffb266638",
};

const datasetNotes = {
  "WebMainBench · English": "English web pages paired with Markdown versions of their main content.",
  "WebMainBench · Chinese": "Chinese web pages with the main content marked directly in the HTML.",
  "Chinese financial news": "Finance articles from 10 Chinese news sites, each paired with the article text.",
  WCXB: "The Web Content Extraction Benchmark labels article text and metadata across many sites.",
  "Engineering blogs": "Our collection of 150 technical posts from 31 engineering blogs.",
  Newspaper: "Saved pages and expected article text from the Newspaper Python library’s tests.",
  NewsXLM: "News articles with field labels across 56 language groups, including three Chinese regions.",
};

// Share each description between the dataset selector and both tables.
const benchmarks = document.getElementById("benchmarks");
const datasetTips = new Map(Object.entries(datasetNotes).map(([name, note], i) => {
  const tip = document.createElement("span");
  tip.className = "score-tip dataset-tip";
  tip.id = `dataset-tip-${i}`;
  tip.setAttribute("role", "tooltip");
  tip.textContent = note;
  tip.hidden = true;
  benchmarks.append(tip);
  return [name, tip];
}));

let activeTip;
function hideDatasetTip() {
  if (activeTip) activeTip.hidden = true;
  activeTip = null;
}

function showDatasetTip(event) {
  const control = event.target.closest('.dataset-link, [name="field-set"]');
  if (!control) return;
  hideDatasetTip();
  const tip = document.getElementById(control.getAttribute("aria-describedby"));
  const rect = control.getBoundingClientRect();
  tip.hidden = false;
  tip.style.left = Math.max(12, Math.min(rect.left, document.documentElement.clientWidth - tip.offsetWidth - 12)) + "px";
  const above = rect.top - tip.offsetHeight - 8;
  tip.style.top = (above >= 8 ? above : rect.bottom + 8) + "px";
  activeTip = tip;
}

benchmarks.addEventListener("mouseover", showDatasetTip);
benchmarks.addEventListener("focusin", showDatasetTip);
benchmarks.addEventListener("mouseout", hideDatasetTip);
benchmarks.addEventListener("focusout", hideDatasetTip);
window.addEventListener("scroll", hideDatasetTip, { passive: true });
window.addEventListener("resize", hideDatasetTip);
document.addEventListener("keydown", event => {
  if (event.key === "Escape") hideDatasetTip();
});

function datasetLink(name, compact = false) {
  const href = sources[name];
  const label = compact ? "View dataset" : name;
  return `<a class="dataset-link" href="${href}" target="_blank" rel="noopener noreferrer"
    aria-describedby="${datasetTips.get(name).id}" aria-label="${compact ? "View dataset for " + name : name}">${label}</a>`;
}

function format(key, value) {
  return isTime(key) ? value.toFixed(2) + " ms" : (value * 100).toFixed(2) + "%";
}

// Rank each metric independently across all extractors, including tied leaders.
function bestScore(results, key) {
  const values = engines.map(name => results[name][key]);
  return isTime(key) ? Math.min(...values) : Math.max(...values);
}

const fieldSection = document.querySelector(".field-comparison");
const fieldTable = fieldSection.querySelector(".field-scores");
const labels = {
  all: "All four fields",
  title: "Title",
  author: "Author",
  date: "Publication date",
  body: "Body",
};

const fieldSets = [...datasets.filter(d => d.fields), { name: "NewsXLM", languages: newsXLM }];
const language = fieldSection.querySelector("#field-language");
for (const group of newsXLM) language.add(new Option(group.name, group.code));
const requested = new URLSearchParams(location.search).get("dataset");
const initialSet = fieldSets.find(d => d.name === requested) ?? fieldSets[0];
fieldSection.querySelector(".metric-switch").innerHTML = fieldSets.map(({ name }) =>
  `<label><input type="radio" name="field-set" value="${name}" aria-describedby="${datasetTips.get(name).id}"${name === initialSet.name ? " checked" : ""}>${name}</label>`
).join("");

const quantity = (n, noun) => `${count(n)} ${noun}${n === 1 ? "" : "s"}`;

function renderFields(mode) {
  const set = fieldSection.querySelector('[name="field-set"]:checked').value;
  const source = fieldSets.find(d => d.name === set);
  const dataset = source.languages?.find(group => group.code === language.value) ?? source;
  fieldSection.querySelector(".language-picker").hidden = !source.languages;
  fieldSection.querySelector("#field-note").textContent = source.languages
    ? "These NewsXLM pages lack meta tags and JSON-LD. Readability and Firecrawl HTML returned no dates, and Firecrawl HTML also returned no authors."
    : "Our WebMainBench, Chinese financial news and Newspaper samples only have body labels. See their results below.";
  const results = dataset.fields[mode];
  const output = mode === "simple" ? "Simple" : "Markdown";
  const scope = source.languages ? `${set}, ${dataset.name}` : set;
  fieldTable.setAttribute("aria-label", [scope, output, "field accuracy"].join(", "));
  const sites = source.languages ? ` from ${quantity(dataset.sites, "site")}` : "";
  fieldSection.querySelector("#field-description").innerHTML =
    `${quantity(dataset.pages, "page")}${sites} · ${count(results.all.n)} with all four labels. Each row uses only pages labeled for that field. ${datasetLink(set, true)}`;
  fieldTable.tBodies[0].innerHTML = Object.entries(labels).map(([key, label]) => {
    const scores = results[key];
    const best = Math.max(...engines.map(name => scores[name]));
    const cells = engines.map(engine => {
      if (!scores.n) return `<td class="unscored" data-engine="${engine}" aria-label="${engine}, no labels">N/A</td>`;
      const hits = scores[engine];
      const percent = (hits / scores.n * 100).toFixed(1) + "%";
      const winner = hits === best;
      const fraction = `${count(hits)}/${count(scores.n)}`;
      const summary = `${engine}, ${count(hits)} of ${quantity(scores.n, "page")}, ${percent}${winner ? ", best in row" : ""}`;
      return `<td class="${winner ? "best-score" : ""}" data-engine="${engine}"
        title="${summary}" aria-label="${summary}">
        ${key === "all" ? `<small>${fraction}</small>` : ""}<span class="score-value">${percent}</span>
      </td>`;
    });
    const sample = scores.n ? quantity(scores.n, "page") : "No labels";
    const heading = key === "all" ? `<span class="all-fields">
      <button type="button" class="metric-help" aria-describedby="all-fields-tip">${label}</button>
      <span class="score-tip" role="tooltip" id="all-fields-tip">How often the extractor got the title, author, date and body right on the same page. Only fully labeled pages count.</span>
    </span>` : label;
    return `<tr class="field-row"><th scope="row">${heading} <small>${sample}</small></th>${cells.join("")}</tr>`;
  }).join("");
}

const jevF1 = new Map([
  ["WebMainBench · English", 0.7624],
  ["WebMainBench · Chinese", 0.7551],
]);

const heading = (label, columns = engines) => `<tr><th scope="col">${label}</th>${columns.map(name =>
  `<th scope="col" data-engine="${name}">${name}</th>`).join("")}</tr>`;

table.tHead.innerHTML = heading("Dataset", [...engines, "Jev"]);
fieldTable.tHead.innerHTML = heading("Field");

function renderComparison(mode) {
  const key = section.querySelector('[name="bench-metric"]:checked').value;
  const output = mode === "simple" ? "Plain text" : "Rendered Markdown text";
  description.textContent = output + " · " + metrics[key][1] +
    (key === "f1" ? " Jev uses plain text on 453 English and 191 Chinese pages." : "");
  table.setAttribute("aria-label", output + ", " + metrics[key][0]);
  // Share a scale across datasets, using the slowest time or 100% F1.
  const max = isTime(key) ? Math.max(...datasets.flatMap(d => engines.map(e => d[mode][e][key]))) : 1;
  table.tBodies[0].innerHTML = datasets.map(dataset => {
    const results = dataset[mode];
    const best = bestScore(results, key);
    const cells = engines.map(name => {
      const value = results[name][key];
      const amount = format(key, value);
      const winner = value === best;
      return `<td data-engine="${name}" class="${winner ? "best-score" : ""}"
        style="--score:${value / max * 100}%" aria-label="${name}, ${amount}${winner ? ", best in row" : ""}"><span class="score-value">${amount}</span></td>`;
    });
    const jev = key === "f1" ? jevF1.get(dataset.name) : undefined;
    cells.push(jev === undefined
      ? '<td data-engine="Jev" class="unscored">N/A</td>'
      : `<td data-engine="Jev" style="--score:${jev * 100}%"><span class="score-value">${format(key, jev)}</span></td>`);
    return `<tr class="summary-row"><th scope="row">${datasetLink(dataset.name)} <small>${count(dataset.pages)} pages</small></th>${cells.join("")}</tr>`;
  }).join("");
}

// Keep the help available to touch and keyboard users as well as on hover.
fieldSection.addEventListener("click", event => {
  event.target.closest(".score-help, button.metric-help")?.focus();
});

// Both controls change the format for the entire benchmark. Preserve each
// comparison's dataset and metric when switching modes.
const switches = document.querySelectorAll("#benchmarks .format-switch input");
function setFormat(mode) {
  for (const input of switches) input.checked = input.value === mode;
  renderFields(mode);
  renderComparison(mode);
}

const currentMode = () => section.querySelector('[name="bench-format"]:checked').value;
for (const input of switches) input.addEventListener("change", () => setFormat(input.value));
section.querySelector(".metric-switch").addEventListener("change", () => renderComparison(currentMode()));
fieldSection.querySelector(".metric-switch").addEventListener("change", () => renderFields(currentMode()));
language.addEventListener("change", () => renderFields(currentMode()));
setFormat(currentMode());
