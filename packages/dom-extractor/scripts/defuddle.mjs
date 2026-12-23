// Compare public HTML inputs with the checked-in Markdown references.
// No Defuddle runtime, network access, training files or fixture IDs in inference.
import { readFileSync, readdirSync } from "node:fs";
import { resolve, join } from "node:path";
import { execFileSync } from "node:child_process";
import { isDeepStrictEqual } from "node:util";
import { parseHTML } from "linkedom";
import { marked } from "marked";
import { extract } from "../dist/index.js";
import * as browser from "../../../site/webxtract.browser.mjs";

if (!process.argv[2])
  throw new Error("Pass the path to a local kepano/defuddle checkout");
const dir = resolve(process.argv[2]);
const snapshot = "aabdc3156a69a45a14fce20b9e4d6c6f571dfb0d";
const head = execFileSync("git", ["-C", dir, "rev-parse", "HEAD"], {
  encoding: "utf8",
}).trim();
if (head !== snapshot)
  throw new Error("Expected Defuddle checkout " + snapshot);
if (
  execFileSync(
    "git",
    [
      "-C",
      dir,
      "status",
      "--porcelain",
      "--",
      "tests/fixtures",
      "tests/expected",
    ],
    { encoding: "utf8" },
  ).trim()
)
  throw new Error("Use an unmodified fixture checkout");
const input = join(dir, "tests/fixtures");
const files = readdirSync(input)
  .filter((f) => f.endsWith(".html"))
  .sort();
if (files.length !== 250) throw new Error("Expected all 250 HTML pages");
globalThis.fetch = async () => {
  throw new Error("Offline benchmark");
};
const blocks = new Set(
  "p h1 h2 h3 h4 h5 h6 pre div li ul ol table td th tr blockquote header footer aside nav figure figcaption br hr dt dd dl section main article address details summary caption".split(
    " ",
  ),
);
function plain(markdown, isHtml = false) {
  const doc = parseHTML(
    "<html><body>" +
      (isHtml ? markdown : marked.parse(markdown)) +
      "</body></html>",
  ).document;
  const out = [];
  function visit(n) {
    if (n.nodeType === 3) {
      out.push(n.nodeValue);
      return;
    }
    if (
      n.nodeType !== 1 ||
      ["script", "style", "template", "noscript"].includes(n.localName)
    )
      return;
    const br = blocks.has(n.localName);
    if (br) out.push(" ");
    for (let ch = n.firstChild; ch; ch = ch.nextSibling) visit(ch);
    if (br) out.push(" ");
  }
  visit(doc.body);
  return out.join("").replace(/\s+/gu, " ").trim();
}
const tokens = (s) =>
  (s || "")
    .normalize("NFKC")
    .toLowerCase()
    .match(/[\p{L}\p{N}]+/gu) || [];
function f1(a, b) {
  const count = new Map();
  for (const word of a) count.set(word, (count.get(word) || 0) + 1);
  let hits = 0;
  for (const word of b) {
    const left = count.get(word);
    if (left) {
      hits++;
      count.set(word, left - 1);
    }
  }
  return hits ? (2 * hits) / (a.length + b.length) : 0;
}
// Score every reference, including empty credits and dates. Keep original
// strings separate from the calendar day used by the article API.
const keys = ["title", "author", "site", "published"];
const metadata = Object.fromEntries(keys.map((k) => [k, 0]));
let allMetadata = 0,
  allExact = 0,
  dayMatches = 0,
  dated = 0,
  datedMatches = 0;
const counts = {
  article: 0,
  text: 0,
  rendered: 0,
  cleanedHtml: 0,
  exactMarkdown: 0,
  parity: 0,
};
let total = 0,
  lowest = 1,
  renderedTotal = 0,
  htmlTotal = 0,
  notesMatched = 0,
  notes = 0,
  nonArticles = 0;
for (const file of files) {
  const html = readFileSync(join(input, file), "utf8");
  const name = file.slice(0, -5);
  const comment = html.match(/<!--\s*(\{"url":.*?\})\s*-->/);
  const url =
    (comment && JSON.parse(comment[1]).url) ||
    "https://" + name.replace(/^[a-z]+--/, "");
  const raw = readFileSync(join(dir, "tests/expected", name + ".md"), "utf8");
  const parts = raw.match(
    /^```json\r?\n([\s\S]+?)\r?\n```\r?\n\r?\n([\s\S]*)$/,
  );
  if (!parts?.[2]) throw Error("Invalid expected Markdown for " + file);
  const expected = parts[2],
    ref = JSON.parse(parts[1]);
  if (keys.some((k) => typeof ref[k] !== "string"))
    throw Error("Missing reference field for " + file);
  const words = tokens(plain(expected));
  const article = await extract(html, { url });
  const options = { url, formats: ["text", "markdown", "html"] };
  const result = await extract(html, options);
  const { parseTime, ...nodeFields } = result;
  const { parseTime: browserTime, ...browserFields } = await browser.extract(
    html,
    options,
  );
  const same =
    [parseTime, browserTime].every((ms) => Number.isFinite(ms) && ms >= 0) &&
    isDeepStrictEqual(nodeFields, browserFields);
  const text = f1(words, tokens(result.bodyText));
  const rendered = f1(words, tokens(plain(result.markdown)));
  const htmlF1 = f1(words, tokens(plain(result.html, true)));
  counts.cleanedHtml += Number(htmlF1 >= 0.9);
  htmlTotal += htmlF1;
  if (name.startsWith("footnotes--")) {
    notes++;
    const definitions = expected.match(/^\[\^[^\]]+\]:/gm) || [];
    notesMatched += Number(result.footnotes.length === definitions.length);
  }
  nonArticles += Number(!result.isArticle);
  counts.article += Number(f1(words, tokens(article.bodyText)) >= 0.9);
  counts.text += Number(text >= 0.9);
  counts.rendered += Number(rendered >= 0.9);
  const exact = result.markdown.trim() === expected.trim();
  counts.exactMarkdown += Number(exact);
  const different = keys.filter((k) => ref[k] !== result[k]);
  for (const k of keys) metadata[k] += Number(ref[k] === result[k]);
  allMetadata += Number(!different.length);
  allExact += Number(!different.length && exact);
  // Preserve the local calendar day of timestamps with a UTC offset.
  const day = ref.published
    ? ref.published.match(/^\d{4}-\d{2}-\d{2}/)?.[0] ||
      new Date(ref.published + " UTC").toISOString().slice(0, 10)
    : null;
  dayMatches += Number(day === result.publishedAt);
  if (day) {
    dated++;
    datedMatches += Number(day === result.publishedAt);
  }
  if (process.argv.includes("--diff-metadata"))
    for (const field of different)
      console.error(
        JSON.stringify({
          file,
          field,
          expected: ref[field],
          actual: result[field],
        }),
      );
  if (!exact && process.argv.includes("--diff-markdown")) {
    const target = expected.trim(),
      actual = result.markdown.trim();
    let offset = 0;
    while (
      offset < Math.min(target.length, actual.length) &&
      target[offset] === actual[offset]
    )
      offset++;
    console.error(
      JSON.stringify({
        file,
        offset,
        expected: target.slice(offset, offset + 64),
        actual: actual.slice(offset, offset + 64),
        renderedF1: rendered,
      }),
    );
  }
  counts.parity += Number(same);
  total += text;
  lowest = Math.min(lowest, text);
  renderedTotal += rendered;
  if (!same || htmlF1 < 0.9 || text < 0.9 || rendered < 0.9)
    console.error(name, { text, rendered, htmlF1, same });
}
const n = files.length;
console.log({
  head,
  n,
  ...counts,
  metadata,
  allMetadata,
  allExact,
  dayMatches,
  datedMatches,
  dated,
  notesMatched,
  notes,
  nonArticles,
  meanTextF1: total / n,
  minimumTextF1: lowest,
  meanHtmlF1: htmlTotal / n,
  meanRenderedF1: renderedTotal / n,
});
if (
  Math.min(counts.text, counts.rendered, counts.cleanedHtml, counts.parity) !==
    n ||
  (process.argv.includes("--strict-metadata") && allMetadata !== n) ||
  (process.argv.includes("--strict-markdown") && counts.exactMarkdown !== n)
)
  process.exitCode = 1;
