import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { gzipSync } from "node:zlib";
import { extract, extractMany, ExtractError } from "../dist/index.js";
import { chooseBlocks } from "../src/selection.js";

test("combined gzip size is under 100 decimal kB", () => {
  const bytes = ["../dist/index.js", "../dist/tiny.bin"].reduce(
    (sum, file) =>
      sum +
      gzipSync(readFileSync(new URL(file, import.meta.url)), { level: 9 })
        .length,
    0,
  );
  assert.ok(bytes < 100000, `Expected <100000 B gzipped, got ${bytes}`);
});

test("rejects invalid or oversized inputs", async () => {
  for (const bad of [
    "",
    null,
    "https://example.com",
    "<html>" + "a".repeat(10485760),
  ]) {
    await assert.rejects(() => extract(bad), ExtractError);
  }
});

test("long gap suppresses weak suggestions but permits a second strong region", () => {
  const b = Array.from({ length: 24 }, () => ({
    tag: "p",
    context: { inArticle: true },
    wordCount: 50,
    linkWordCount: 0,
  }));
  const p = new Float32Array(24);
  p[0] = 0.9;
  p[20] = 0.6;
  p[22] = 0.95;
  assert.deepEqual(chooseBlocks(b, p, 0.5), [0, 22]);
});

const title = "Using a queue to distribute work across many machines";
const body = Array.from(
  { length: 10 },
  (_, i) =>
    "<p>In experiment " +
    i +
    " each worker takes a message off the queue and processes it. We can control the number of jobs in flight by adjusting the number of available workers.</p>",
).join("");

for (const name of [null, "Tae Kim"]) {
  test("extracts article " + (name ? "with credit" : "without credit"), async () => {
    const html =
      "<html><head><title>" +
      title +
      "</title>" +
      (name ? '<meta name="author" content="' + name + '">' : "") +
      "</head><body><article><h1>" +
      title +
      "</h1>" +
      (name
        ? '<p class="byline">By <a rel="author">' + name + "</a></p>"
        : "") +
      '<time datetime="2025-04-10">April 10, 2025</time>' +
      body +
      "</article><footer>Post on LinkedIn</footer></body></html>";
    const result = await extract(html, {
      url: "https://example.com/blog/distributing-work",
    });
    assert.equal(result.isArticle, true);
    assert.equal(result.title, title);
    assert.equal(result.publishedAt, "2025-04-10");
    assert.deepEqual(result.authors, name ? [name] : []);
    assert.ok(result.authorPresence >= 0 && result.authorPresence <= 1);
    assert.match(result.bodyText, /experiment 9/);
    assert.doesNotMatch(result.bodyText, /LinkedIn/);
  });
}

test("extractMany handles mixed valid and invalid pages", async () => {
  const html = readFileSync(new URL("../../../examples/article.html", import.meta.url), "utf8");
  const batch = await extractMany([html, "not html"], {
    url: "https://example.org/blog/batched-writes",
  });
  assert.equal(batch.results.length, 2);
  assert.equal(batch.results[0].status, "ok");
  assert.equal(batch.results[0].result.title, "Why we batched our writes");
  assert.deepEqual(batch.results[0].result.authors, ["Tae Kim"]);
  assert.equal(batch.results[1].status, "error");
});
