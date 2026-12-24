import { test } from "node:test";
import assert from "node:assert/strict";
import { extract } from "../dist/index.js";
import { articleEdges } from "../research/v10/edges.js";
import { parseHtml, extractBlocks } from "../src/html-tree.js";

const story = Array.from({ length: 6 }, (_, i) =>
  `<p>At station ${i}, researchers measured the water level before the spillway opened. The morning reading differed from the previous day because of heavy rain upstream. The river had risen several inches in the course of an hour.</p>`,
).join("");
const items = Array.from({ length: 6 }, (_, i) =>
  `<tr><td><a href="/report/${i}">Read the bulletin for district ${i}</a></td></tr>`,
).join("");
const links = `<table>${items}</table>`;
const body = `<section>${story}</section>`;

// Fix the votes here so a future model change cannot silently stop testing
// the edge policy by rejecting the candidate before it reaches that step.
function select(html, votes) {
  const blocks = extractBlocks(parseHtml(html), []);
  const scores = blocks.map((b, i) => votes?.(b, i) ?? (b.tag === "p" ? 0.95 : 0.6));
  const ids = scores.flatMap((value, i) => value >= 0.5 ? [i] : []);
  return articleEdges(blocks, ids, scores);
}

test("separate navigation tables at either end, retaining all story paragraphs", () => {
  assert.deepEqual(select(links + body + links), [1, 2, 3, 4, 5, 6]);
  assert.deepEqual(select(links + body + links, (_, i) => i === 3 ? 0.1 : 0.95),
    [1, 2, 4, 5, 6]);
});

test("preserve explicit data tables, article tables and a linked appendix in the same section", () => {
  for (const table of [
    `<table role="grid">${items}</table>`,
    `<table><caption>Sources</caption>${items}</table>`,
    `<table><tr><th>References</th></tr>${items}</table>`,
  ]) assert.equal(select(body + table).length, 7);
  assert.equal(select(`<article>${body}${links}</article>`).length, 7);
  assert.equal(select(`<section>${story}${links}</section>`).length, 7);
});

test("a navigation block between sections cannot truncate the conclusion", () => {
  assert.equal(select(body + links + body).length, 13);
  assert.equal(select(body + '<div class="menu">Menu</div><blockquote>Conclusion</blockquote>').length, 8);
});

test("short or uncertain prose cannot displace other blocks", () => {
  assert.equal(select(links + "<section><p>A short introduction.</p></section>").length, 2);
  assert.equal(select(links + body, () => 0.6).length, 7);
});

test("the public text and Markdown paths agree on a detached footer", async () => {
  const footer = story.replaceAll("station", "newsletter");
  const html = `<html><head><title>River station reports</title></head><body>${body}<div class="footer">${footer}</div></body></html>`;
  const plain = await extract(html);
  const rich = await extract(html, { formats: ["markdown"] });
  assert.deepEqual(plain.bodyBlockIds, rich.bodyBlockIds);
  for (const content of [plain.bodyText, rich.markdown]) {
    assert.match(content, /At station 0/);
    assert.match(content, /At station 5/);
    assert.doesNotMatch(content, /newsletter/);
  }
});

const weakNotice = "<div><p>Subscribe to new reports.</p></div>";

test("navigation separates a detached notice but cannot truncate a later section", () => {
  const gap = '<div><a href="/a">Previous</a></div><div><a href="/b">Next</a></div>';
  const scores = b => b.linkCount ? 0.1 : b.text.includes("station") ? 0.95 : 0.6;
  assert.deepEqual(select(body + gap + weakNotice, scores), select(body, scores));
  for (const continuation of [
    "<h2>Further observations</h2>" + weakNotice,
    "<pre>measure()</pre>",
    "<table><tr><th>Gauge</th><td>17</td></tr></table>",
    "<blockquote>From the field log</blockquote>",
    story,
  ]) {
    const html = body + gap + continuation;
    assert.equal(select(html, scores).length, select(body + continuation, scores).length);
  }
});

test("a later main can contain the story when the first main only holds metadata", async () => {
  const html = `<body><article><main><h1>The river</h1><ul><li>2024-01-04</li></ul></main>
    <main>${story}</main></article><article>More</article></body>`;
  const result = await extract(html, { formats: ["markdown"] });
  assert.match(result.markdown, /At station 0/);
  assert.match(result.markdown, /At station 5/);
});

test("separate links either side of an unselected data table do not form a menu", () => {
  const link = '<div><a href="/">Source</a></div>';
  const data = `<table><tr><th>Field notes</th><td>${story}</td></tr></table>`;
  const scores = b => b.tag === "table" || b.linkCount ? 0.1 : b.text.includes("station") ? 0.95 : 0.6;
  assert.equal(select(body + link + data + link + weakNotice, scores).length, 7);
});

test("discard stray text following a page footer without dropping the final paragraph", () => {
  const html = `<html><body>${body}<footer>Site navigation</footer></body>Some stray data</html>`;
  const ids = select(html, b => b.context.inFooter ? 0.1 : b.tag === "p" ? 0.95 : 0.6);
  assert.deepEqual(ids, select(body));
});

test("a collapsed link menu after the story differs from an attached bibliography", () => {
  const menu = "<div>" + Array.from({ length: 6 }, (_, i) =>
    `<a href="/index/${i}">Archive page ${i}</a>`,
  ).join(" ") + "</div>";
  assert.deepEqual(select(body + menu), select(body));
  assert.equal(select(`<section>${story}${menu}</section>`).length, 7);
  assert.equal(select(`<main>${body}${menu}</main>`).length, 7);
  assert.equal(select(body + menu + body).length, 13);
});
