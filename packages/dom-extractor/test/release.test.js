import test from "node:test";
import assert from "node:assert/strict";
import { extract, extractMany } from "../dist/index.js";
import { extractMany as parallel } from "../dist/batch.js";

const input = '<article><h1>Summer</h1><p>The trail reached the <em>lake</em>.</p><img src="/photo.jpg"></article>';
const url = "https://example.org/post";
test("text is the default and rich is opt-in", async () => {
  const plain = await extract(input, { url });
  assert.deepEqual(await extract(input, { url, mode: "text" }), plain);
  assert.ok("bodyText" in plain);
  for (const key of ["html", "markdown", "content", "contentMarkdown"]) assert.ok(!(key in plain));
  for (const mode of ["document", "article"]) await assert.rejects(extract(input, { mode }), TypeError);
});
test("rich output agrees across browser, Node, batches and worker threads", async () => {
  const opts = { url, mode: "rich" };
  const { parseTime, modelVersion, ...expected } = await extract(input, opts);
  assert.match(expected.bodyText, /trail/);
  assert.match(expected.html, /<em>lake<\/em>/);
  assert.match(expected.markdown, /\*lake\*/);
  assert.equal(expected.images[0].src, "https://example.org/photo.jpg");
  assert.ok(!("content" in expected || "contentMarkdown" in expected));
  const browser = await import("../dist/browser.js");
  const batch = await extractMany([input], opts);
  const [worker] = await parallel([{ html: input, url }], { mode: "rich", workers: 1 });
  for (const result of [await browser.extract(input, opts), batch.results[0].result, worker.result]) {
    const { parseTime, modelVersion, ...fields } = result;
    assert.equal(typeof parseTime, "number");
    assert.deepEqual(fields, expected);
  }
});
