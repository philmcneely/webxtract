import assert from "node:assert/strict";
import { test } from "node:test";
import { extract } from "../dist/index.js";
import { parseHtml, extractBlocks } from "../src/html-tree.js";
import { parseDateString } from "../src/dates.js";
import { trimPage } from "../src/prune.js";

const sentence = "研究团队在不同季节收集了河流的水样，并且记录了降雨前后的变化。";
const paragraphs = count => Array.from({ length: count }, (_, i) =>
  `<p>第${i + 1}段，${sentence}${sentence}</p>`
).join("");

test("inline emphasis preserves Han text and link density without changing explicit spaces", () => {
  const [a, b, c] = extractBlocks(parseHtml(
    "<p>河流与森林</p><p>河流<strong>与</strong>森林</p>" +
    "<p>阅读 <a href='/'>河流与森林</a> 报告</p>"
  ), []);
  assert.equal(b.text, a.text);
  assert.equal(b.wordCount, a.wordCount);
  assert.ok(a.wordCount > 1);
  assert.equal(c.linkWordCount, a.wordCount);
  assert.equal(c.text, "阅读 河流与森林 报告");
});

test("publication survives an effective date before or after it", async () => {
  const published = "发布日期：2025年7月11日";
  for (const dateline of [
    published + "（自2026年2月1日起施行）",
    published + " 生效日期：2026年2月1日",
    "施行日期：2026年2月1日 " + published,
  ]) {
    assert.equal(parseDateString(dateline)?.iso, "2025-07-11");
    const html = `<article><h1>河流水质检测规定</h1><p>${dateline}</p>${paragraphs(8)}</article>`;
    for (const formats of [["text"], ["markdown"]])
      assert.equal((await extract(html, { formats })).publishedAt, "2025-07-11");
  }
  assert.equal(parseDateString("本规定自2026年2月1日起施行。"), null);
});

test("recover the dominant delayed article without unhiding other panels or children", () => {
  const html = `<div style="visibility:hidden">${paragraphs(6)}
    <div hidden>Private</div><div style="display:none">Closed</div>
    <div aria-hidden="true">Hidden</div></div>`;
  const [article, ...privateNodes] = parseHtml(html).findAll("div");
  assert.equal(article.context.isHidden, false);
  assert.ok(privateNodes.every(n => n.context.isHidden));
  for (const attrs of ['hidden', 'aria-hidden="true"', 'role="dialog"', 'role="tabpanel"'])
    assert.ok(parseHtml(html.replace("<div ", "<div " + attrs + " ")).find("div").context.isHidden);
  assert.ok(parseHtml(paragraphs(6) + html).find("div").context.isHidden);
  assert.doesNotMatch(trimPage('<script>var ct = "1581517074";</script>'), /pubdate/);
});

test("a long continuous article keeps its tail and drops the newsletter", async () => {
  const html = `<article><h1>流域水文调查报告</h1><section>${paragraphs(1000)}</section>
    <section aria-label="newsletter"><h2>Subscribe</h2><p>Sign up for alerts.</p></section></article>`;
  const simple = await extract(html);
  assert.match(simple.bodyText, /第1000段/);
  assert.equal(simple.bodyText.match(/第\d+段/g).length, 1000);
  assert.doesNotMatch(simple.bodyText, /Sign up/);
});

test("an article heading takes precedence over a large following consent panel", async () => {
  const html = `<main><article><h1>流域水文调查报告</h1>${paragraphs(4)}</article>
    <div role="dialog">${"<p>Manage your cookie choices and advertising preferences.</p>".repeat(60)}</div></main>`;
  const { markdown } = await extract(html, { formats: ["markdown"] });
  assert.match(markdown, /第4段/);
  assert.doesNotMatch(markdown, /cookie choices/);
});

test("a Han heading with a short site suffix is not repeated in Markdown", async () => {
  const title = "春季水文调查的初步结果";
  const html = `<title>${title} | 日报</title><article><h1>${title}</h1>
    <div>摘要：${sentence}</div><p>${sentence}${sentence}</p>${paragraphs(5)}</article>`;
  const result = await extract(html, { formats: ["markdown"] });
  assert.equal(result.title, title);
  assert.ok(result.markdown.startsWith(sentence));
  assert.ok(!result.markdown.includes(title));
});

test("a long chapter keeps short transitions, code and its final paragraphs outside article tags", async () => {
  const chapter = Array.from({ length: 900 }, (_, i) =>
    (i % 50 === 0 ? `<h2>Section ${i}</h2><pre>code(${i})</pre>` : "") +
    `<p>第${i}段，${sentence}${sentence}</p>`
  ).join("");
  const html = `<body><div><h1>流域水文调查报告</h1>${chapter}
    <p class="promotion">Subscribe for alerts</p></div>
    <footer><p>Contact the publisher</p></footer></body>`;
  const simple = await extract(html);
  const rich = await extract(html, { formats: ["markdown"] });
  for (const text of [simple.bodyText, rich.markdown]) {
    assert.equal(text.match(/第\d+段/g).length, 900);
    assert.match(text, /Section 850[\s\S]*code\(850\)[\s\S]*第899段/);
    assert.doesNotMatch(text, /Subscribe|Contact the publisher/);
  }
  assert.deepEqual(simple.bodyBlockIds, rich.bodyBlockIds);
  assert.deepEqual(simple.bodyBlockIds, [...new Set(simple.bodyBlockIds)].sort((a, b) => a - b));
});
