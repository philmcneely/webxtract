import test from "node:test";
import assert from "node:assert/strict";
import { extract } from "../dist/index.js";
import { parseHtml, extractBlocks } from "../src/html-tree.js";
import { trimPage } from "../src/prune.js";

const paragraphs = Array.from({ length: 3 }, (_, i) =>
  `<p>At station ${i}, researchers measured the water level before the spillway opened. The morning reading differed from the previous day because of heavy rain upstream. The river had risen several inches in the course of an hour.</p>`,
);
const story = paragraphs.join("");
const directory = Array.from({ length: 80 }, (_, i) =>
  `<div><a href="/reports/${i}">The ${i} most recent public reports</a></div>`,
).join("");
const page = body => `<body>${directory}<div>${body}</div></body>`;
const blocks = html => extractBlocks(parseHtml(html), []);
const layout = (content, attrs = "") =>
  `<table ${attrs}><tr><td><a href="/">Home</a></td><td>${content}</td></tr>
   <tr><td>Archive</td><td><a href="/contact">Contact</a></td></tr></table>`;

test("mixed case raw text tags stop at the first matching end tag", () => {
  const data = '<script type="application/ld+json">{"name":"Water"}</SCRIPT>';
  const html = `<SCRIPT>head()</Script >${data}<Style>x{}</STYLE>
    ${story}<style>y{}</style><script>tail()</script>`;
  assert.equal(trimPage(html).trim(), `${data}
    ${story}`);
  assert.equal(trimPage("<script>unfinished"), "<script>unfinished");
});

test("a missing head end tag leaves centered body content visible", async () => {
  const html = `<head><title>The river</title><center>${story}</center>`;
  const plain = await extract(html);
  const rich = await extract(html, { formats: ["markdown"] });
  assert.match(plain.bodyText, /At station 2/);
  assert.match(rich.markdown, /At station 2/);
  assert.ok(!("bodyText" in rich));
});

test("a dominant layout table exposes one prose column and preserves following block ids", () => {
  const b = blocks(layout(story) + "<p>End</p>");
  assert.equal(b.filter(x => x.tag === "p").length, 4);
  assert.equal(b.at(-1).text, "End");
  assert.deepEqual(b.map(x => x.blockId), b.map((_, i) => i));
});

test("grids, multiple cards, indexes and tables inside long stories stay atomic", () => {
  const cards = paragraphs.map(p => `<div>${p}</div>`).join("");
  for (const html of [
    layout(cards),
    layout(story, 'role="grid"'),
    layout(story).replace("<tr>", "<caption>Samples</caption><tr>"),
    layout(story).replace("<td>", "<th>").replace("</td>", "</th>"),
    layout(story).replace("Archive", story),
    layout(directory),
    `<table role="table"><tr><td>${story}</td></tr></table>`,
  ]) assert.deepEqual(blocks(html).map(b => b.tag), ["table"]);
  assert.equal(blocks(story + story + layout(story)).at(-1).tag, "table");
});

test("strong neighboring paragraphs can outweigh a link-heavy page", async () => {
  const result = await extract(page(story));
  assert.equal(result.isArticle, true);
  assert.ok(result.isArticleConfidence >= 0.5);
  assert.equal(result.bodyText, paragraphs.map(p => p.slice(3, -4)).join("\n\n"));
});

test("unrelated or auxiliary paragraphs cannot vote together to promote a directory", async () => {
  for (const content of [
    directory,
    paragraphs.map(p => `<div>${p}</div>`).join(""),
    `<div class="related">${story}</div>`,
    `<div class="byline">${story}</div>`,
    `<div hidden>${story}</div>`,
    `<div role="navigation">${story}</div>`,
    `<a href="/">${story}</a>`,
  ]) {
    const result = await extract(page(content));
    assert.equal(result.isArticle, false);
    assert.equal(result.bodyText, null);
    assert.deepEqual(result.bodyBlockIds, []);
  }
});

test("ignore empty spacer paragraphs but keep image-separated cards atomic", () => {
  const spaced = blocks(layout(paragraphs.join("<p></p>")));
  assert.equal(spaced.filter(b => b.tag === "p").length, 3);
  const gallery = blocks(layout(paragraphs.join('<p><img src="cover.jpg"></p>')));
  assert.deepEqual(gallery.map(b => b.tag), ["table"]);
});

test("preserve a story inside a hidden-state form and trim search controls", () => {
  const form = `<form><input type="hidden" name="view">${story}</form>`;
  const search = '<form><p>Search the archive</p><input name="q"></form>';
  assert.equal(trimPage(form + search).trim(), form);
});

test("a malformed table cannot discard a story outside its direct rows", () => {
  const html = `<table><tr><td>Menu</td></tr><center>${story}</center></table>`;
  assert.equal(blocks(html).filter(b => b.tag === "p").length, 3);
});

test("one long prose cell can carry a document without separate paragraphs", async () => {
  const parts = paragraphs.map(p => p.slice(3, -4));
  const html = `<table><tr><td>${[...parts, ...parts].join("<br>")}</td></tr></table>`;
  const result = await extract(html);
  assert.equal(result.isArticle, true);
  assert.deepEqual(result.bodyBlockIds, [0]);
  for (const part of parts) assert.ok(result.bodyText.includes(part));
});

test("short catalog entries, raw data and program listings are not prose runs", async () => {
  const labels = Array.from({ length: 20 }, (_, i) =>
    `<div>Product ${i} Name Name Name</div>`,
  ).join("");
  for (const html of [
    directory + labels,
    "<pre>" + "000 120 150 210 908 076\n".repeat(40) + "</pre>",
    "<pre>" + "let x = 42; let i = 0;\n".repeat(40) + "</pre>",
  ]) {
    const result = await extract(html);
    assert.equal(result.isArticle, false);
    assert.equal(result.bodyText, null);
  }
});
