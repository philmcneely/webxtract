import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { gzipSync } from "node:zlib";
import { extract, extractMany, modelVersion } from "../dist/index.js";
import { extractMany as parallel } from "../dist/batch.js";

const input = '<article><h1>Summer</h1><p>The trail reached the <em>lake</em>.</p><img src="/photo.jpg"></article>';
const url = "https://example.org/post";

test("release bundles stay under 100 KB gzipped and match site browser build and version", async () => {
  const read = (path) => readFileSync(new URL(path, import.meta.url));
  const { name, version } = JSON.parse(read("../package.json"));
  const versionId = name + "-" + version;
  for (const file of ["../dist/index.js", "../dist/browser.js"]) {
    const bytes = gzipSync(read(file), { level: 9 }).length;
    assert.ok(bytes < 100000, file + " weighs " + bytes + " bytes gzipped");
  }
  const browser = await import("../dist/browser.js");
  assert.equal(modelVersion, versionId);
  assert.equal(browser.modelVersion, versionId);
  assert.deepEqual(read("../dist/browser.js"), read("../../../site/webxtract.browser.mjs"));
});

test("text is the default and rich is opt-in", async () => {
  const plain = await extract(input, { url });
  assert.deepEqual(await extract(input, { url, formats: ["text"] }), plain);
  assert.ok("bodyText" in plain);
  for (const key of ["html", "markdown", "content", "contentMarkdown", "wordCount", "parseTime", "schemaOrgData", "metaTags"])
    assert.ok(!(key in plain));
  for (const mode of ["document", "article"]) await assert.rejects(extract(input, { mode }), TypeError);
});

test("rich output agrees across browser, Node, batches and worker threads", async () => {
  const opts = { url, formats: ["text", "markdown", "html"] };
  const { parseTime, modelVersion: _, ...expected } = await extract(input, opts);
  assert.match(expected.bodyText, /trail/);
  assert.match(expected.html, /<em>lake<\/em>/);
  assert.match(expected.markdown, /\*lake\*/);
  assert.equal(expected.images[0].src, "https://example.org/photo.jpg");
  assert.ok(!("content" in expected || "contentMarkdown" in expected));
  const browser = await import("../dist/browser.js");
  const batch = await extractMany([input], opts);
  const workers = await parallel([{ html: input, url }, { html: "" }], { ...opts, workers: 2 });
  assert.equal(batch.modelVersion, modelVersion);
  assert.ok(workers[1].error);
  assert.deepEqual(await parallel([]), []);
  for (const result of [await browser.extract(input, opts), batch.results[0].result, workers[0].result]) {
    const { parseTime, modelVersion, ...fields } = result;
    assert.equal(typeof parseTime, "number");
    assert.deepEqual(fields, expected);
  }
});

test("only requested body formats are returned, with consistent rich metadata", async () => {
  const all = ["text", "markdown", "html"];
  const full = await extract(input, { url, formats: all });
  const browser = await import("../dist/browser.js");
  for (const formats of [["markdown"], ["html"], ["text", "html"], ["markdown", "text"], ["html", "markdown"], ["markdown", "markdown"]]) {
    const { parseTime, ...expected } = full;
    for (const key of all) {
      if (!formats.includes(key)) delete expected[key === "text" ? "bodyText" : key];
    }
    for (const fn of [extract, browser.extract]) {
      const { parseTime, ...actual } = await fn(input, { url, formats });
      assert.deepEqual(actual, expected);
    }
  }
});

test("a Markdown-only batch omits both HTML and plain text", async () => {
  const formats = ["markdown"];
  const batch = await extractMany([input, ""], { url, formats });
  const [worker] = await parallel([{ html: input, url }], { workers: 1, formats });
  assert.equal(batch.results[1].status, "error");
  for (const result of [batch.results[0].result, worker.result]) {
    assert.match(result.markdown, /\*lake\*/);
    assert.ok(!("bodyText" in result || "html" in result));
    assert.equal(result.images.length, 1);
  }
});

test("reject malformed formats and obsolete mode instead of silently losing content", async () => {
  for (const formats of [null, "html", [], ["text", "pdf"], ["rich"], [null], Array(1)])
    await assert.rejects(extract(input, { formats }), TypeError);
  await assert.rejects(extract(input, { mode: "rich" }), /formats/);
  await assert.rejects(extract(input, { formats: ["html"], mode: "text" }), /formats/);
});
