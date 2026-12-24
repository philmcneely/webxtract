// Offline comparison against human-labeled text. Run from packages/dom-extractor.
// Usage and the pinned corpus revision are in research/v10/README.md.
import { readFileSync, readdirSync, existsSync } from "node:fs";
import { join } from "node:path";
import { extract } from "../../../dist/index.js";
import { plain, f1Tokens } from "./compatibility.mjs";

const [dir, engine = "webxtract"] = process.argv.slice(2);
if (!dir) throw Error("Expected a local path to the Chinese HTML corpus");
globalThis.fetch = async () => { throw Error("Offline benchmark"); };

const read = file => readFileSync(file, "utf8").replace(/\r\n?/g, "\n");
const rows = [], seen = new Set();
const source = join(dir, "source_html");
for (const site of readdirSync(source, { withFileTypes: true })) {
  if (!site.isDirectory()) continue;
  const folder = join(source, site.name);
  for (const file of readdirSync(folder).sort()) {
    if (!file.endsWith(".html")) continue;
    const label = join(dir, "label_content", site.name, file.replace(/\.html$/, ".txt"));
    const ref = existsSync(label) && read(label).trim();
    const html = read(join(folder, file));
    if (!ref || /<title>403 Forbidden<\/title>/i.test(html) || seen.has(html)) continue;
    seen.add(html);
    rows.push({ html, ref });
  }
}
if (!rows.length) throw Error("No labeled pages found");
let seed = 33;
for (let i = rows.length - 1; i > 0; i--) {
  seed = seed * 16807 % 2147483647;
  const j = seed % (i + 1);
  [rows[i], rows[j]] = [rows[j], rows[i]];
}

// Whitespace tokenization would treat an entire unsegmented sentence as
// one token. Use overlapping character pairs and count repeated pairs.
function pairs(text) {
  const s = text.normalize("NFKC").toLowerCase().replace(/[^\p{L}\p{N}]/gu, "");
  return Array.from({ length: s.length - 1 }, (_, i) => s.slice(i, i + 2));
}

const url = "https://example.org/";
let run;
if (engine === "webxtract") {
  run = async (html, format) => {
    const result = await extract(html, { formats: [format] });
    return format === "markdown" ? result.markdown : result.bodyText;
  };
} else if (engine === "readability") {
  const { Readability } = await import("@mozilla/readability");
  const { parseHTML } = await import("linkedom");
  const { default: Turndown } = await import("turndown");
  const td = new Turndown();
  run = (html, format) => {
    const { document } = parseHTML(html);
    Object.defineProperty(document, "URL", { value: url });
    const result = new Readability(document).parse();
    return format === "markdown" ? td.turndown(result?.content || "") : result?.textContent;
  };
} else if (engine === "defuddle") {
  const { Defuddle } = await import("defuddle/node");
  run = async (html, format) => {
    const markdown = format === "markdown";
    const result = await Defuddle(html, url, { markdown, useAsync: false, fetch: globalThis.fetch });
    return markdown ? result.content : plain(result.content || "", true);
  };
} else throw Error("Unknown engine");

const stats = { text: [], markdown: [] };
for (let i = -Math.min(32, rows.length - 1); i < rows.length; i++) {
  const { html, ref } = rows[Math.abs(i)];
  const gold = pairs(ref);
  const order = i & 1 ? ["markdown", "text"] : ["text", "markdown"];
  for (const format of order) {
    let result = "", error = false;
    const start = performance.now();
    try {
      result = await run(html, format) || "";
    } catch {
      error = true;
    }
    const ms = performance.now() - start;
    if (i < 0) continue;
    const text = format === "markdown" ? plain(result) : result;
    stats[format].push({ ms, error, empty: !text.trim(), f1: f1Tokens(gold, pairs(text)) });
  }
}

for (const [format, samples] of Object.entries(stats)) {
  const n = samples.length;
  const sorted = samples.map(r => r.ms).sort((a, b) => a - b);
  const latency = p => +sorted[Math.ceil(n * p) - 1].toFixed(3);
  console.log({
    engine, format, n,
    passed: samples.filter(r => r.f1 >= 0.9).length,
    meanF1: samples.reduce((sum, r) => sum + r.f1, 0) / n,
    empty: samples.filter(r => r.empty).length,
    errors: samples.filter(r => r.error).length,
    p50ms: latency(0.5), p95ms: latency(0.95),
  });
}
