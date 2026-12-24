import { test } from "node:test";
import assert from "node:assert/strict";
import { extract } from "../dist/index.js";
import { parseHtml, extractBlocks } from "../src/html-tree.js";

const report = "Recorded observations of seagulls along the eastern coastline have risen for a third consecutive summer. The survey includes daily counts at three different locations.";
const directory = Array.from({ length: 80 }, (_, i) =>
  `<div><a href="/${i}">Explore the recent reports ${i}</a></div>`
).join("");

test("a heading and a short story survive an oversized directory", async () => {
  const html = directory + `<article><h1>Coastal survey</h1><p>${report}</p></article>`;
  const result = await extract(html);
  assert.equal(result.isArticle, true);
  assert.ok(result.bodyText.includes(report));
  assert.doesNotMatch(result.bodyText, /Explore the recent/);
  assert.ok(result.isArticleConfidence >= 0.5 && result.isArticleConfidence <= 1);
  assert.ok(result.bodyConfidence >= 0 && result.bodyConfidence <= 1);
});

test("a directory heading does not authorize promoting repeated teasers", async () => {
  const teasers = Array.from({ length: 10 }, (_, i) =>
    `<article><a href="/${i}">Item ${i}</a><p>${report}</p></article>`
  ).join("");
  const result = await extract(directory + "<h1>Reports</h1>" + teasers);
  assert.equal(result.isArticle, false);
  assert.equal(result.bodyText, null);
});

test("a declared articleBody can end before the recommendation list", async () => {
  const paragraphs = Array.from({ length: 5 }, (_, i) =>
    `<p>At station ${i}. ${report}</p>`
  ).join("");
  const links = Array.from({ length: 7 }, (_, i) =>
    `<p><a href="/${i}">Other updates for this week and more ${i}</a></p>`
  ).join("");
  const html = `<div itemprop="articleBody">${paragraphs}<div class="related">${links}</div></div>`;
  const result = await extract(html, { formats: ["markdown", "html"] });
  for (const value of [result.markdown, result.html]) {
    assert.match(value, /At station 4/);
    assert.doesNotMatch(value, /Other updates/);
  }
});

test("ticker and form control contents cannot contribute to prose density", () => {
  const html = `<div>Before <select><option>Not prose</option></select>
    <textarea>Not prose</textarea><marquee>Not prose</marquee> after</div>`;
  const blocks = extractBlocks(parseHtml(html), []);
  assert.deepEqual(blocks.map(b => b.text), ["Before after"]);
});

test("unwrap a presentation table without splitting a data grid inside it", () => {
  const grid = '<table><tr><th>Area</th><th>Count</th></tr><tr><td>North</td><td>7</td></tr></table>';
  const html = `<table role="presentation"><tr><td><p>${report}</p></td><td>${grid}</td></tr></table>`;
  const blocks = extractBlocks(parseHtml(html), []);
  assert.deepEqual(blocks.map(b => b.tag), ["p", "table"]);
  assert.equal(blocks[0].text, report);
});
