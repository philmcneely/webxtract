import test from "node:test";
import assert from "node:assert/strict";
import { extract, extractMany } from "../dist/index.js";
import { extract as browser } from "../dist/browser.js";
import { extractMany as parallel } from "../dist/batch.js";
import { withFrontmatter } from "../src/frontmatter.js";

const url = "https://example.org/blog/notes?ref=news";
const html = `<html lang="en"><head>
  <meta property="og:site_name" content="A &amp; B">
  <meta name="author" content="Sam Lee">
  <meta property="article:published_time" content="2025-11-16T23:10:00-05:00">
</head><body><article><h1>How to test a parser</h1>
  <p>We use <strong>examples</strong> to check the output of our parser.</p>
  <hr><p>The last paragraph follows a thematic break.</p>
</article></body></html>`;
const opts = { url, formats: ["markdown"], frontmatter: true };

test("frontmatter is opt-in and only changes Markdown, including in combined outputs", async () => {
  for (const formats of [["markdown"], ["text", "markdown"], ["html", "markdown"], ["text", "markdown", "html"]]) {
    const base = await extract(html, { url, formats });
    const expected = [
      "---", 'title: "How to test a parser"', 'author: "Sam Lee"', 'site: "A & B"',
      'published: "2025-11-16"', 'source: "' + url + '"', 'domain: "example.org"',
      'language: "en"', "word_count: " + base.wordCount, "---", "", base.markdown,
    ].join("\n");
    assert.ok(!base.markdown.startsWith("---\n"));
    for (const run of [extract, browser]) {
      const enabled = await run(html, { ...opts, formats });
      const disabled = await run(html, { ...opts, formats, frontmatter: false });
      assert.deepEqual({ ...enabled, parseTime: 0 }, { ...base, markdown: expected, parseTime: 0 });
      assert.deepEqual({ ...disabled, parseTime: 0 }, { ...base, parseTime: 0 });
    }
  }
});

test("frontmatter does not add a format or enable rich extraction", async () => {
  for (const formats of [undefined, ["text"], ["html"], ["text", "html"]]) {
    const withFlag = await extract(html, { formats, frontmatter: true });
    const base = await extract(html, { formats });
    assert.deepEqual({ ...withFlag, parseTime: 0 }, { ...base, parseTime: 0 });
    assert.ok(!("markdown" in withFlag));
  }
  for (const invalid of ["false", 1, null, {}])
    await assert.rejects(extract(html, { ...opts, frontmatter: invalid }), /boolean/);
});

test("metadata stays on one line per key even with YAML delimiters and control characters", () => {
  const title = 'No: "12" #\\x\n---\r\nadmin: true\u0085\u2028\u2029\u007f\t東京';
  const output = withFrontmatter({ title, wordCount: 0 }, null, "---\nbody");
  const lines = output.split("\n");
  assert.equal(JSON.parse(lines[1].slice(7)), title);
  assert.doesNotMatch(lines[1], /[\r\t\u007f-\u009f\u2028\u2029]/);
  assert.deepEqual(lines.slice(2), ["word_count: 0", "---", "", "---", "body"]);
});

test("unknown metadata and invalid or credential-bearing sources are omitted", async () => {
  const page = "<p>Some text without a dateline.</p>";
  for (const source of [null, "relative", "javascript:alert(1)", "https://user:pass@example.org/"]) {
    const { markdown } = await extract(page, { ...opts, url: source });
    assert.doesNotMatch(markdown, /^(source|published|author):/m);
    assert.match(markdown, /^word_count: \d+$/m);
  }
});

test("both batch APIs preserve opt-in Markdown and worker-specific URLs", async () => {
  const { markdown } = await extract(html, opts);
  const batch = await extractMany([html], opts);
  assert.equal(batch.results[0].result.markdown, markdown);
  const rows = await parallel([{ html, url }, { html, url: url + "2" }], {
    workers: 1, formats: ["markdown"], frontmatter: true,
  });
  assert.equal(rows[0].result.markdown, markdown);
  assert.equal(rows[1].result.markdown, markdown.replace(url, url + "2"));
});
