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
